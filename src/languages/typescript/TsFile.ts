import type { SourceFile } from "../../domain/SourceFile";
import { CodeText } from "../shared/CodeText";

/** Exported names taken from a module. "*" means the whole module may be used. */
export type ImportedNames = string[] | "*";

export interface TsImport {
  /** The text between the quotes, e.g. "./user.service" or "@/lib/db". */
  specifier: string;
  names: ImportedNames;
}

export interface TsReExport {
  specifier: string;
  /** null for `export * from`. */
  names: Array<{ original: string; exported: string }> | null;
}

/** Where a local name comes from: `import { a as b } from "x"` binds b to ("x", "a"). */
export interface TsBinding {
  specifier: string;
  importedName: string;
}

/** The imports and exports of one TypeScript or JavaScript file, read with regular expressions. */
export class TsFile {
  readonly code: CodeText;
  readonly imports: TsImport[] = [];
  readonly reExports: TsReExport[] = [];
  readonly bindings = new Map<string, TsBinding>();
  readonly exportedNames = new Set<string>();
  /** CommonJS modules assign to module.exports; any name may come out of them. */
  readonly usesCommonJsExports: boolean;

  constructor(readonly source: SourceFile) {
    this.code = new CodeText(source.content);
    const text = this.code.text;

    this.readEsImports(text);
    this.readRequires(text);
    this.readReExports(text);
    this.readExports(text);
    this.usesCommonJsExports = /\b(module\.exports|exports\.\w+\s*=)/.test(text);
  }

  /** A barrel only passes on what other files export, e.g. an index.ts full of `export * from`. */
  get isBarrel(): boolean {
    return this.reExports.length > 0 && this.exportedNames.size === 0 && !this.usesCommonJsExports;
  }

  importsFrom(...packagePrefixes: string[]): boolean {
    return this.imports.some(({ specifier }) =>
      packagePrefixes.some((prefix) => specifier === prefix || specifier.startsWith(`${prefix}/`)),
    );
  }

  private readEsImports(text: string): void {
    const importFrom = /\bimport\s+(?:type\s+)?([\w$*\s{},]+?)\s+from\s*["']([^"'\n]+)["']/g;
    for (const [, clause, specifier] of text.matchAll(importFrom)) {
      const names: string[] = [];
      let wholeModule = false;

      const namespace = /\*\s+as\s+([\w$]+)/.exec(clause);
      if (namespace) {
        wholeModule = true;
        this.bindings.set(namespace[1], { specifier, importedName: "*" });
      }
      const defaultImport = /^\s*([\w$]+)\s*(?:,|$)/.exec(clause);
      if (defaultImport) {
        names.push("default");
        this.bindings.set(defaultImport[1], { specifier, importedName: "default" });
      }
      for (const item of (/\{([^}]*)\}/.exec(clause)?.[1] ?? "").split(",")) {
        const named = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(item);
        if (!named) continue;
        names.push(named[1]);
        this.bindings.set(named[2] ?? named[1], { specifier, importedName: named[1] });
      }
      this.imports.push({ specifier, names: wholeModule ? "*" : names });
    }

    const sideEffectOrDynamic = /\bimport\s*\(?\s*["']([^"'\n]+)["']/g;
    for (const [, specifier] of text.matchAll(sideEffectOrDynamic)) this.imports.push({ specifier, names: "*" });
  }

  private readRequires(text: string): void {
    const requireCall = /(?:\b(?:const|let|var)\s+([\w$]+|\{[^}]*\})\s*=\s*)?\brequire\(\s*["']([^"'\n]+)["']\s*\)/g;
    for (const [, target, specifier] of text.matchAll(requireCall)) {
      if (!target) {
        this.imports.push({ specifier, names: "*" });
      } else if (target.startsWith("{")) {
        const names: string[] = [];
        for (const item of target.slice(1, -1).split(",")) {
          const named = /^\s*([\w$]+)(?:\s*:\s*([\w$]+))?\s*$/.exec(item);
          if (!named) continue;
          names.push(named[1]);
          this.bindings.set(named[2] ?? named[1], { specifier, importedName: named[1] });
        }
        this.imports.push({ specifier, names });
      } else {
        this.bindings.set(target, { specifier, importedName: "*" });
        this.imports.push({ specifier, names: "*" });
      }
    }
  }

  private readReExports(text: string): void {
    for (const [, list, specifier] of text.matchAll(/\bexport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"'\n]+)["']/g)) {
      const names = list
        .split(",")
        .map((item) => /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(item))
        .filter((named): named is RegExpExecArray => named !== null)
        .map((named) => ({ original: named[1], exported: named[2] ?? named[1] }));
      this.reExports.push({ specifier, names });
      this.imports.push({ specifier, names: names.map((name) => name.original) });
    }
    for (const [, specifier] of text.matchAll(/\bexport\s+\*\s*(?:as\s+[\w$]+\s+)?from\s*["']([^"'\n]+)["']/g)) {
      this.reExports.push({ specifier, names: null });
      this.imports.push({ specifier, names: "*" });
    }
  }

  private readExports(text: string): void {
    const declaration =
      /\bexport\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:abstract\s+)?(?:function\*?|class|const|let|var|interface|type|enum|namespace)\s+([\w$]+)/g;
    for (const [, name] of text.matchAll(declaration)) this.exportedNames.add(name);
    if (/\bexport\s+default\b/.test(text)) this.exportedNames.add("default");

    for (const [, list] of text.matchAll(/\bexport\s+\{([^}]*)\}(?!\s*from)/g)) {
      for (const item of list.split(",")) {
        const named = /([\w$]+)\s*$/.exec(item.trim());
        if (named) this.exportedNames.add(named[1]);
      }
    }
  }
}
