import type { Codebase } from "../../domain/Codebase";
import type { SourceFile } from "../../domain/SourceFile";
import { GoFile, type GoImport } from "./GoFile";

interface GoModule {
  /** Directory that contains go.mod. */
  directory: string;
  /** The module path declared in go.mod, e.g. "github.com/acme/shop". */
  path: string;
}

/** A function or method found by name. */
export interface GoCallable {
  file: GoFile;
  line: number;
  /** "Name" for functions, "Receiver.Name" for methods. */
  symbol: string;
  receiver: string | null;
}

const MOCK_TYPE_NAME = /^(Mock|Fake|Stub)|(Mock|Fake|Stub)$/;

/** Index of all Go code in a codebase: modules, packages and their declarations. */
export class GoProject {
  private readonly files = new Map<SourceFile, GoFile>();
  private readonly packages = new Map<string, GoFile[]>(); // by directory
  private readonly modules: GoModule[] = [];

  constructor(codebase: Codebase) {
    for (const source of codebase.files) {
      if (source.language === "Go module") {
        const modulePath = /^module\s+(\S+)/m.exec(source.content)?.[1];
        if (modulePath) this.modules.push({ directory: source.directory, path: modulePath });
      }
      if (source.language !== "Go" || source.isTest) continue;

      const file = new GoFile(source);
      this.files.set(source, file);
      const siblings = this.packages.get(file.directory) ?? [];
      siblings.push(file);
      this.packages.set(file.directory, siblings);
    }
    // The longest module path must win when modules are nested.
    this.modules.sort((left, right) => right.path.length - left.path.length);
  }

  fileOf(source: SourceFile): GoFile | undefined {
    return this.files.get(source);
  }

  get allFiles(): GoFile[] {
    return [...this.files.values()];
  }

  /** All files of the package the given file belongs to (the file itself included). */
  packageOf(file: GoFile): GoFile[] {
    return this.packages.get(file.directory) ?? [];
  }

  /** The files of an imported package, or null when the import is not part of the codebase. */
  resolveImport(importPath: string): GoFile[] | null {
    for (const module of this.modules) {
      if (importPath === module.path) return this.packages.get(module.directory) ?? null;
      if (importPath.startsWith(`${module.path}/`)) {
        return this.packages.get(module.directory + importPath.slice(module.path.length)) ?? null;
      }
    }
    return this.resolveImportWithoutModule(importPath);
  }

  /** The name a file uses to refer to an imported package. */
  localNameOf(goImport: GoImport, packageFiles: GoFile[]): string {
    return goImport.alias ?? packageFiles[0]?.packageName ?? goImport.path.split("/").pop()!;
  }

  /** Full import path of the file's package; the folder path when no go.mod is known. */
  importPathOf(file: GoFile): string {
    const module = this.modules.find(
      (candidate) => file.directory === candidate.directory || file.directory.startsWith(`${candidate.directory}/`),
    );
    if (module) return module.path + file.directory.slice(module.directory.length);
    const lastSlash = file.source.path.lastIndexOf("/");
    return lastSlash === -1 ? file.packageName : file.source.path.slice(0, lastSlash);
  }

  /** Files that declare the type and files that declare methods on it, inside one package. */
  filesOfType(typeName: string, packageFiles: GoFile[]): GoFile[] {
    return packageFiles.filter(
      (file) => file.declaresType(typeName) || file.methods.some((method) => method.receiver === typeName),
    );
  }

  /**
   * Go interfaces are satisfied implicitly, so implementations are found by method names:
   * a type implements the interface when it has every method the interface lists.
   */
  filesImplementing(interfaceMethods: string[]): GoFile[][] {
    const implementations: GoFile[][] = [];
    for (const packageFiles of this.packages.values()) {
      const methodsByType = new Map<string, Set<string>>();
      for (const file of packageFiles) {
        for (const method of file.methods) {
          const names = methodsByType.get(method.receiver) ?? new Set<string>();
          names.add(method.name);
          methodsByType.set(method.receiver, names);
        }
      }
      for (const [typeName, methodNames] of methodsByType) {
        if (MOCK_TYPE_NAME.test(typeName)) continue;
        if (interfaceMethods.every((name) => methodNames.has(name))) {
          implementations.push(this.filesOfType(typeName, packageFiles));
        }
      }
    }
    return implementations;
  }

  /**
   * Finds the function or method a handler expression points at, e.g. `Create` in `userHandler.Create`.
   * Closer declarations win: same file, same package, imported packages, then the whole project.
   */
  findCallable(name: string, from: GoFile, receiverHint: string | null): GoCallable | null {
    const importedFiles = from.imports.flatMap((goImport) => this.resolveImport(goImport.path) ?? []);
    const searchAreas = [[from], this.packageOf(from), importedFiles, this.allFiles];

    for (const area of searchAreas) {
      const found = area.flatMap((file) => this.callablesNamed(name, file));
      if (found.length === 1) return found[0];
      if (found.length > 1) {
        const hinted = found.filter((callable) => this.matchesHint(callable, receiverHint));
        return hinted.length === 1 ? hinted[0] : null; // ambiguous: better no answer than a wrong one
      }
    }
    return null;
  }

  private callablesNamed(name: string, file: GoFile): GoCallable[] {
    const callables: GoCallable[] = [];
    const functionLine = file.functions.get(name);
    if (functionLine) callables.push({ file, line: functionLine, symbol: name, receiver: null });
    for (const method of file.methods) {
      if (method.name === name) {
        callables.push({ file, line: method.line, symbol: `${method.receiver}.${name}`, receiver: method.receiver });
      }
    }
    return callables;
  }

  private matchesHint(callable: GoCallable, receiverHint: string | null): boolean {
    if (!receiverHint || !callable.receiver) return false;
    const receiver = callable.receiver.toLowerCase();
    const hint = receiverHint.toLowerCase();
    return receiver === hint || receiver.includes(hint) || hint.includes(receiver);
  }

  /**
   * Without go.mod (the target is a sub-folder of a module) the import path is matched
   * against folder names: "github.com/acme/shop/internal/store" -> ".../internal/store".
   */
  private resolveImportWithoutModule(importPath: string): GoFile[] | null {
    const segments = importPath.split("/");
    if (!segments[0].includes(".")) return null; // standard library
    for (let start = 1; start < segments.length; start++) {
      const suffix = `/${segments.slice(start).join("/")}`;
      const matching = [...this.packages.keys()].filter((directory) => directory.endsWith(suffix));
      if (matching.length === 1) return this.packages.get(matching[0])!;
    }
    return null;
  }
}
