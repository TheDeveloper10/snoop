import type { SourceFile } from "../../domain/SourceFile";
import { CodeText } from "../shared/CodeText";

export interface GoImport {
  /** Name written in front of the import path, if any ("_" and "." included). */
  alias: string | null;
  path: string;
}

export interface GoMethod {
  receiver: string;
  name: string;
  line: number;
}

export interface GoType {
  name: string;
  line: number;
  /** Method names when the type is an interface, otherwise null. */
  interfaceMethods: string[] | null;
  /** The text of the type body, used to look for embedded types. */
  body: string;
}

/** The top-level declarations of one Go file, read with regular expressions. */
export class GoFile {
  readonly code: CodeText;
  readonly packageName: string;
  readonly imports: GoImport[] = [];
  /** Function name -> line. */
  readonly functions = new Map<string, number>();
  readonly methods: GoMethod[] = [];
  readonly types: GoType[] = [];
  /** Names of package-level variables and constants. */
  readonly values = new Set<string>();
  /** Every identifier that appears anywhere in the file. */
  readonly identifiers: Set<string>;

  constructor(readonly source: SourceFile) {
    this.code = new CodeText(source.content);
    const text = this.code.text;

    this.packageName = /^package\s+(\w+)/m.exec(text)?.[1] ?? "";
    this.identifiers = new Set(text.match(/[A-Za-z_]\w*/g) ?? []);
    this.readImports(text);
    this.readFunctionsAndMethods();
    this.readTypes();
    this.readValues(text);
  }

  get directory(): string {
    return this.source.directory;
  }

  declaresType(name: string): boolean {
    return this.types.some((type) => type.name === name);
  }

  /** True when the file declares a package-level function, type, variable or constant with this name. */
  declares(name: string): boolean {
    return this.functions.has(name) || this.values.has(name) || this.declaresType(name);
  }

  private readImports(text: string): void {
    // import alias "path"
    for (const single of text.matchAll(/^import[ \t]+(?:([\w.]+)[ \t]+)?"([^"\n]+)"/gm)) {
      this.imports.push({ alias: single[1] ?? null, path: single[2] });
    }
    // import ( alias "path" ... )
    for (const block of text.matchAll(/^import\s*\(([\s\S]*?)\n\)/gm)) {
      for (const line of block[1].matchAll(/^[ \t]*(?:([\w.]+)[ \t]+)?"([^"\n]+)"/gm)) {
        this.imports.push({ alias: line[1] ?? null, path: line[2] });
      }
    }
  }

  private readFunctionsAndMethods(): void {
    for (const match of this.code.matches(/^func\s+(\w+)\s*[(\[]/gm)) {
      this.functions.set(match[1], this.code.lineAt(match.index));
    }
    const method = /^func\s*\(\s*(?:\w+\s+)?\*?\s*(\w+)(?:\[[^\]]*\])?\s*\)\s*(\w+)\s*\(/gm;
    for (const match of this.code.matches(method)) {
      this.methods.push({ receiver: match[1], name: match[2], line: this.code.lineAt(match.index) });
    }
  }

  private readTypes(): void {
    // Covers `type Name ...` and the entries of a `type ( ... )` block (which are indented).
    const typeStart = /^(?:type[ \t]+|[ \t]+)(\w+)(?:\[[^\]]*\])?[ \t]+(struct|interface)\b[ \t]*\{/gm;
    for (const match of this.code.matches(typeStart)) {
      const open = match.index + match[0].length - 1;
      const close = this.code.closingBracket(open);
      const body = close === -1 ? "" : this.code.text.slice(open + 1, close);
      const interfaceMethods =
        match[2] === "interface" ? [...body.matchAll(/^\s*(\w+)\s*\(/gm)].map((method) => method[1]) : null;
      this.types.push({ name: match[1], line: this.code.lineAt(match.index), interfaceMethods, body });
    }
    // Remaining named types: `type UserID string`, `type Handler func(...)`.
    for (const match of this.code.matches(/^type[ \t]+(\w+)(?:\[[^\]]*\])?[ \t]+[^\s{(]/gm)) {
      if (!this.declaresType(match[1])) {
        this.types.push({ name: match[1], line: this.code.lineAt(match.index), interfaceMethods: null, body: "" });
      }
    }
  }

  private readValues(text: string): void {
    for (const match of text.matchAll(/^(?:var|const)[ \t]+(\w+)/gm)) this.values.add(match[1]);
    for (const block of text.matchAll(/^(?:var|const)\s*\(([\s\S]*?)\n\)/gm)) {
      for (const match of block[1].matchAll(/^\s*([A-Za-z_]\w*)/gm)) this.values.add(match[1]);
    }
  }
}
