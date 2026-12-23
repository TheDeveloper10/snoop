import type { Codebase } from "../../domain/Codebase";
import type { SourceFile } from "../../domain/SourceFile";
import { TsFile, type ImportedNames } from "./TsFile";
import { TsModuleResolver } from "./TsModuleResolver";

/** Index of all TypeScript and JavaScript code in a codebase. */
export class TsProject {
  private readonly files = new Map<SourceFile, TsFile>();
  private readonly resolver: TsModuleResolver;

  constructor(codebase: Codebase) {
    this.resolver = new TsModuleResolver(codebase);
    for (const source of codebase.files) {
      if ((source.language === "TypeScript" || source.language === "JavaScript") && !source.isTest) {
        this.files.set(source, new TsFile(source));
      }
    }
  }

  fileOf(source: SourceFile): TsFile | undefined {
    return this.files.get(source);
  }

  get allFiles(): TsFile[] {
    return [...this.files.values()];
  }

  /**
   * The project files an import really brings in.
   *
   * Importing `{ UserService }` from a barrel (index.ts) should lead to user.service.ts,
   * not to every file the barrel re-exports, so barrels are looked through.
   */
  resolveImport(from: SourceFile, specifier: string, names: ImportedNames): SourceFile[] {
    const target = this.resolver.resolve(from, specifier);
    return target ? this.providersOf(target, names, new Set()) : [];
  }

  private providersOf(target: SourceFile, names: ImportedNames, visited: Set<SourceFile>): SourceFile[] {
    const file = this.files.get(target);
    if (!file || !file.isBarrel || visited.has(target)) return [target];
    visited.add(target);

    const providers = new Set<SourceFile>();
    for (const reExport of file.reExports) {
      const next = this.resolver.resolve(target, reExport.specifier);
      if (!next) continue;

      let wanted: ImportedNames;
      if (names === "*") wanted = "*";
      else if (reExport.names === null) wanted = names.filter((name) => this.provides(next, name, new Set()));
      else wanted = reExport.names.filter(({ exported }) => names.includes(exported)).map(({ original }) => original);

      if (wanted === "*" || wanted.length > 0) {
        for (const provider of this.providersOf(next, wanted, visited)) providers.add(provider);
      }
    }
    return providers.size > 0 ? [...providers] : [target];
  }

  /** True when the file exports the name itself or passes it on from another file. */
  private provides(target: SourceFile, name: string, visited: Set<SourceFile>): boolean {
    const file = this.files.get(target);
    if (!file || visited.has(target)) return false;
    visited.add(target);
    if (file.exportedNames.has(name) || file.usesCommonJsExports) return true;

    return file.reExports.some((reExport) => {
      if (reExport.names && !reExport.names.some(({ exported }) => exported === name)) return false;
      const next = this.resolver.resolve(target, reExport.specifier);
      return next ? this.provides(next, name, visited) : false;
    });
  }

  /** Line where a function, method, constant or object property with this name is defined, or null. */
  findDefinitionLine(file: TsFile, name: string): number | null {
    if (name === "default") {
      const defaultExport = /\bexport\s+default\b/.exec(file.code.text);
      return defaultExport ? file.code.lineAt(defaultExport.index) : null;
    }

    const escaped = name.replace(/\$/g, "\\$");
    const modifiers = "(?:(?:public|private|protected|static|async|readonly|override)\\s+)*";
    const functionValue = "(?:async\\s*)?(?:function\\b|\\(|[\\w$]+\\s*=>)";
    const definitions = [
      `\\bfunction\\s*\\*?\\s*(${escaped})\\b`,
      `\\b(?:const|let|var)\\s+(${escaped})\\s*[:=]`,
      `^[ \\t]*${modifiers}(${escaped})\\s*=\\s*${functionValue}`, // class property holding a function
      `^[ \\t]*${modifiers}(${escaped})\\s*(?:<[^>\\n]*>)?\\([^)]*\\)\\s*(?::[^={\\n]+)?\\{`, // method
      `\\b(${escaped})\\s*:\\s*${functionValue}`, // object property holding a function
      `\\bexports\\.(${escaped})\\s*=`,
    ];
    for (const definition of definitions) {
      const match = new RegExp(definition, "m").exec(file.code.text);
      if (match) return file.code.lineAt(match.index + match[0].indexOf(match[1]));
    }
    return null;
  }
}
