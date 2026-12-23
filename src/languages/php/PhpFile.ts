import type { SourceFile } from "../../domain/SourceFile";
import type { Annotation } from "../shared/AnnotationScanner";
import { CodeText } from "../shared/CodeText";
import { PhpAttributeScanner } from "./PhpAttributeScanner";
import { PhpSyntax } from "./PhpSyntax";

/** `use App\Services\OrderService as Orders;` */
export interface PhpImport {
  /** "App\Services\OrderService", without a leading backslash. */
  name: string;
  /** The name the file uses for it: "Orders", or "OrderService" without an `as`. */
  alias: string;
}

export interface PhpType {
  name: string;
  kind: "class" | "interface" | "trait" | "enum";
  isAbstract: boolean;
  /** Offset where the declaration starts. */
  offset: number;
  /** Offset of the "}" that closes the body. */
  end: number;
  line: number;
  /** Extended and implemented types, as written in the code. */
  superTypes: string[];
  annotations: Annotation[];
}

/** A named function or a method. Closures are not listed. */
export interface PhpFunction {
  name: string;
  /** Offset of the `function` keyword. */
  offset: number;
  /** Offset where the body ends (or the declaration, for a method without a body). */
  end: number;
  line: number;
  /** The text between the parentheses. */
  parameters: string;
  isPublic: boolean;
  /** The type the method is written in; null for a function outside any type. */
  owner: PhpType | null;
  annotations: Annotation[];
}

// Not a declaration: `Foo::class` and the anonymous `new class extends Base`.
const TYPE_DECLARATION =
  /(?<![\w$>:\\])(?:(?:abstract|final|readonly)\s+)*(class|interface|trait|enum)\s+(?!extends\b|implements\b)([A-Za-z_]\w*)/g;
const FUNCTION_DECLARATION = /\bfunction\s+&?\s*([A-Za-z_]\w*)\s*\(/g;
const IMPORT_STATEMENT = /^[ \t]*use\s+(?!function\b|const\b)([^;()]+);/gm;
/** What may stand between a declaration's attributes and its keyword: `public static`, `final`, ... */
const ONLY_MODIFIERS = /^[\w\s]{0,80}$/;

/** The declarations of one PHP file, read with regular expressions. */
export class PhpFile {
  readonly code: CodeText;
  /** "" for a file without a namespace. */
  readonly namespace: string;
  readonly imports: PhpImport[];
  readonly types: PhpType[];
  readonly functions: PhpFunction[];
  /** Every identifier that appears anywhere in the code. */
  readonly identifiers: Set<string>;

  constructor(readonly source: SourceFile) {
    this.code = new CodeText(source.content, new PhpSyntax());
    const text = this.code.text;

    this.namespace = /^\s*namespace\s+([\w\\]+)\s*[;{]/m.exec(text)?.[1] ?? "";
    this.identifiers = new Set(text.match(/[A-Za-z_]\w*/g) ?? []);
    this.types = this.readTypes();
    this.functions = this.readFunctions();
    this.imports = this.readImports();
    this.attachAttributes();
  }

  get primaryType(): PhpType | undefined {
    return this.types[0];
  }

  /** "App\Services\OrderService" for the type OrderService of this file. */
  qualifiedNameOf(type: PhpType): string {
    return this.namespace ? `${this.namespace}\\${type.name}` : type.name;
  }

  /** The type whose body contains the offset. */
  typeAt(offset: number): PhpType | null {
    return this.types.find((type) => type.offset <= offset && offset <= type.end) ?? null;
  }

  methodsOf(type: PhpType): PhpFunction[] {
    return this.functions.filter((candidate) => candidate.owner === type);
  }

  method(type: PhpType, name: string): PhpFunction | undefined {
    return this.methodsOf(type).find((method) => method.name === name);
  }

  /** A function that is declared outside any type. */
  functionNamed(name: string): PhpFunction | undefined {
    return this.functions.find((candidate) => candidate.owner === null && candidate.name === name);
  }

  /** True for code that runs when the file itself is requested or included: outside every type and named function. */
  isTopLevel(offset: number): boolean {
    const insideFunction = this.functions.some((candidate) => candidate.offset <= offset && offset <= candidate.end);
    return !insideFunction && this.typeAt(offset) === null;
  }

  /**
   * The full name of a class the way PHP resolves it: `OrderService` or `Services\OrderService`
   * -> "App\Services\OrderService", through the imports and the namespace of this file.
   */
  qualify(className: string): string {
    if (className.startsWith("\\")) return className.slice(1);
    const [first, ...rest] = className.split("\\");
    const imported = this.imports.find((phpImport) => phpImport.alias === first);
    if (imported) return [imported.name, ...rest].join("\\");
    return this.namespace ? `${this.namespace}\\${className}` : className;
  }

  private readTypes(): PhpType[] {
    const types: PhpType[] = [];
    for (const match of this.code.matches(TYPE_DECLARATION)) {
      const bodyStart = this.code.text.indexOf("{", match.index);
      const end = bodyStart === -1 ? -1 : this.code.closingBracket(bodyStart);
      if (end === -1) continue;

      types.push({
        name: match[2],
        kind: match[1] as PhpType["kind"],
        isAbstract: /\babstract\b/.test(match[0]),
        offset: match.index,
        end,
        line: this.code.lineAt(match.index),
        superTypes: this.readSuperTypes(this.code.text.slice(match.index + match[0].length, bodyStart)),
        annotations: [],
      });
    }
    return types;
  }

  /** Reads `extends A implements B, C` (an interface can extend several). */
  private readSuperTypes(header: string): string[] {
    const listed = [
      /\bextends\s+([\w\\,\s]+?)(?=\bimplements\b|$)/.exec(header)?.[1] ?? "",
      /\bimplements\s+([\w\\,\s]+)$/.exec(header)?.[1] ?? "",
    ];
    return listed
      .join(",")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
  }

  private readFunctions(): PhpFunction[] {
    const functions: PhpFunction[] = [];
    for (const match of this.code.matches(FUNCTION_DECLARATION)) {
      const parametersStart = match.index + match[0].length - 1;
      const parametersEnd = this.code.closingBracket(parametersStart);
      if (parametersEnd === -1) continue;

      const lineStart = this.code.text.lastIndexOf("\n", match.index) + 1;
      const modifiers = this.code.text.slice(lineStart, match.index);
      functions.push({
        name: match[1],
        offset: match.index,
        end: this.endOfFunction(parametersEnd),
        line: this.code.lineAt(match.index),
        parameters: this.code.text.slice(parametersStart + 1, parametersEnd),
        isPublic: !/\b(private|protected)\b/.test(modifiers),
        owner: this.typeAt(match.index),
        annotations: [],
      });
    }
    return functions;
  }

  /** After the parameters comes an optional return type, then a body or (abstract and interface methods) a ";". */
  private endOfFunction(parametersEnd: number): number {
    const next = /[{;]/.exec(this.code.text.slice(parametersEnd));
    if (!next || next[0] === ";") return parametersEnd;
    const bodyEnd = this.code.closingBracket(parametersEnd + next.index);
    return bodyEnd === -1 ? parametersEnd : bodyEnd;
  }

  /** `use A\B;`, `use A\B as C;` and `use A\{B, C as D};` in front of the first type (inside a type, `use` pulls in a trait). */
  private readImports(): PhpImport[] {
    const firstType = this.types[0]?.offset ?? Infinity;
    const imports: PhpImport[] = [];
    for (const match of this.code.matches(IMPORT_STATEMENT)) {
      if (match.index > firstType) break;
      const group = /^([\w\\]+)\\\{([^}]*)\}$/.exec(match[1].trim());
      const prefix = group ? `${group[1]}\\` : "";
      for (const item of (group ? group[2] : match[1]).split(",")) {
        const parsed = /^\\?([\w\\]+)(?:\s+as\s+(\w+))?$/.exec(item.trim());
        if (!parsed) continue;
        const name = prefix + parsed[1];
        imports.push({ name, alias: parsed[2] ?? name.split("\\").pop()! });
      }
    }
    return imports;
  }

  /** Gives every type and function the attributes that are written in front of it. */
  private attachAttributes(): void {
    const declarations = [...this.types, ...this.functions].sort((left, right) => left.offset - right.offset);
    for (const attributed of new PhpAttributeScanner().scan(this.source.content, this.code)) {
      const target = declarations.find((declaration) => declaration.offset >= attributed.offset);
      if (target && ONLY_MODIFIERS.test(this.code.text.slice(attributed.offset, target.offset))) {
        target.annotations.push(...attributed.annotations);
      }
    }
  }
}
