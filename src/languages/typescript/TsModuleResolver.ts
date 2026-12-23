import { posix } from "node:path";
import type { Codebase } from "../../domain/Codebase";
import type { SourceFile } from "../../domain/SourceFile";

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte"];
const JAVASCRIPT_EXTENSION = /\.[cm]?jsx?$/;

interface PathAlias {
  /** e.g. "@/*" or "config". */
  pattern: string;
  /** Absolute target patterns, e.g. "C:/repo/src/*". */
  targets: string[];
}

/** The parts of a tsconfig.json / jsconfig.json that change how imports are resolved. */
interface CompilerPaths {
  baseDirectory: string | null;
  aliases: PathAlias[];
}

interface WorkspacePackage {
  name: string;
  directory: string;
  /** Entry file named in package.json, relative to the package. */
  entry: string | null;
}

/**
 * Turns an import specifier into the project file it points at.
 * Handles relative paths, tsconfig `paths`/`baseUrl` and packages of the same monorepo.
 * Imports of third-party packages resolve to nothing: their code is not part of the analysis.
 */
export class TsModuleResolver {
  private readonly compilerPathsByDirectory = new Map<string, CompilerPaths>();
  private readonly workspacePackages: WorkspacePackage[] = [];
  private readonly nearestCompilerPaths = new Map<string, CompilerPaths | null>();

  constructor(private readonly codebase: Codebase) {
    for (const file of codebase.files) {
      const fileName = file.path.split("/").pop()!;
      if (fileName === "tsconfig.json" || fileName === "jsconfig.json") {
        const compilerPaths = this.readCompilerPaths(file, new Set());
        if (compilerPaths) this.compilerPathsByDirectory.set(file.directory, compilerPaths);
      }
      if (fileName === "package.json") {
        const manifest = this.parseJson(file.content);
        if (typeof manifest?.name !== "string") continue;
        const entry = [manifest.source, manifest.module, manifest.main, manifest.types].find((value) => typeof value === "string");
        this.workspacePackages.push({ name: manifest.name, directory: file.directory, entry: entry ?? null });
      }
    }
  }

  resolve(from: SourceFile, specifier: string): SourceFile | undefined {
    if (specifier.startsWith(".")) return this.probe(posix.join(from.directory, specifier));
    if (specifier.startsWith("/")) return undefined;

    return (
      this.resolveWithCompilerPaths(from, specifier) ??
      this.resolveWorkspacePackage(specifier)
    );
  }

  private resolveWithCompilerPaths(from: SourceFile, specifier: string): SourceFile | undefined {
    const compilerPaths = this.compilerPathsFor(from.directory);
    if (!compilerPaths) return undefined;

    for (const alias of compilerPaths.aliases) {
      const wildcard = this.matchAlias(alias.pattern, specifier);
      if (wildcard === null) continue;
      for (const target of alias.targets) {
        const resolved = this.probe(target.replace("*", wildcard));
        if (resolved) return resolved;
      }
    }
    // With baseUrl, "services/user" means "<baseUrl>/services/user".
    return compilerPaths.baseDirectory ? this.probe(posix.join(compilerPaths.baseDirectory, specifier)) : undefined;
  }

  /** Returns the text matched by "*", "" for an exact match, or null when the alias does not apply. */
  private matchAlias(pattern: string, specifier: string): string | null {
    const star = pattern.indexOf("*");
    if (star === -1) return pattern === specifier ? "" : null;
    const prefix = pattern.slice(0, star);
    const suffix = pattern.slice(star + 1);
    if (!specifier.startsWith(prefix) || !specifier.endsWith(suffix)) return null;
    return specifier.slice(prefix.length, specifier.length - suffix.length);
  }

  private resolveWorkspacePackage(specifier: string): SourceFile | undefined {
    for (const workspacePackage of this.workspacePackages) {
      if (specifier === workspacePackage.name) {
        const entryPoints = [workspacePackage.entry, "src/index", "index"].filter((entry): entry is string => Boolean(entry));
        for (const entry of entryPoints) {
          const resolved = this.probe(posix.join(workspacePackage.directory, entry));
          if (resolved) return resolved;
        }
      }
      if (specifier.startsWith(`${workspacePackage.name}/`)) {
        const subPath = specifier.slice(workspacePackage.name.length + 1);
        return (
          this.probe(posix.join(workspacePackage.directory, subPath)) ??
          this.probe(posix.join(workspacePackage.directory, "src", subPath))
        );
      }
    }
    return undefined;
  }

  /** Tries the path as written, with every source extension, and as a folder with an index file. */
  private probe(path: string): SourceFile | undefined {
    const candidates = [path];
    if (JAVASCRIPT_EXTENSION.test(path)) {
      // TypeScript projects import "./user.js" while the file on disk is "./user.ts".
      const withoutExtension = path.replace(JAVASCRIPT_EXTENSION, "");
      candidates.push(...SOURCE_EXTENSIONS.map((extension) => withoutExtension + extension));
    }
    candidates.push(...SOURCE_EXTENSIONS.map((extension) => path + extension));
    candidates.push(...SOURCE_EXTENSIONS.map((extension) => `${path}/index${extension}`));

    for (const candidate of candidates) {
      const file = this.codebase.fileAtAbsolutePath(candidate);
      if (file) return file;
    }
    return undefined;
  }

  /** The closest tsconfig.json / jsconfig.json at or above a directory. */
  private compilerPathsFor(directory: string): CompilerPaths | null {
    const cached = this.nearestCompilerPaths.get(directory);
    if (cached !== undefined) return cached;

    let nearest: CompilerPaths | null = null;
    for (let current = directory; ; current = posix.dirname(current)) {
      const found = this.compilerPathsByDirectory.get(current);
      if (found) {
        nearest = found;
        break;
      }
      if (current === posix.dirname(current)) break;
    }
    this.nearestCompilerPaths.set(directory, nearest);
    return nearest;
  }

  private readCompilerPaths(configFile: SourceFile, visited: Set<SourceFile>): CompilerPaths | null {
    if (visited.has(configFile)) return null;
    visited.add(configFile);

    const config = this.parseJson(configFile.content);
    if (!config) return null;
    const options = config.compilerOptions ?? {};
    const inherited = this.readExtendedCompilerPaths(configFile, config.extends, visited);

    const baseDirectory =
      typeof options.baseUrl === "string" ? posix.join(configFile.directory, options.baseUrl) : (inherited?.baseDirectory ?? null);
    if (!options.paths) return { baseDirectory, aliases: inherited?.aliases ?? [] };

    const aliasRoot = baseDirectory ?? configFile.directory;
    const aliases = Object.entries(options.paths as Record<string, string[]>).map(([pattern, targets]) => ({
      pattern,
      targets: targets.map((target) => posix.join(aliasRoot, target)),
    }));
    return { baseDirectory, aliases };
  }

  private readExtendedCompilerPaths(configFile: SourceFile, extended: unknown, visited: Set<SourceFile>): CompilerPaths | null {
    if (typeof extended !== "string" || !extended.startsWith(".")) return null;
    const parentPath = posix.join(configFile.directory, extended);
    const parent = this.codebase.fileAtAbsolutePath(parentPath) ?? this.codebase.fileAtAbsolutePath(`${parentPath}.json`);
    return parent ? this.readCompilerPaths(parent, visited) : null;
  }

  /** tsconfig files may contain comments and trailing commas. */
  private parseJson(content: string): any {
    try {
      return JSON.parse(content);
    } catch {
      try {
        const withoutComments = content.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, text) => text ?? "");
        return JSON.parse(withoutComments.replace(/,(\s*[}\]])/g, "$1"));
      } catch {
        return null;
      }
    }
  }
}
