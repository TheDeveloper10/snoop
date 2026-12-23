import type { SourceFile } from "../../domain/SourceFile";
import { AnnotationScanner, type AnnotatedDeclaration, type Annotation } from "../shared/AnnotationScanner";
import { CodeText } from "../shared/CodeText";

export interface JavaImport {
  /** "com.acme.UserService", or "com.acme" for a wildcard import. */
  name: string;
  isWildcard: boolean;
  isStatic: boolean;
}

export interface JavaType {
  name: string;
  kind: "class" | "interface" | "enum" | "record";
  isAbstract: boolean;
  /** Offset of the class/interface keyword. */
  offset: number;
  line: number;
  /** Simple names of the extended and implemented types. */
  superTypes: string[];
  annotations: Annotation[];
}

export interface JavaAnnotatedMethod {
  name: string;
  line: number;
  annotations: Annotation[];
  /** The type the method is written in. */
  owner: JavaType | null;
}

const TYPE_DECLARATION = /(?<![.\w@])(class|interface|enum|record)\s+([A-Z]\w*)/g;

/** The declarations of one Java file, read with regular expressions. */
export class JavaFile {
  readonly code: CodeText;
  readonly packageName: string;
  readonly imports: JavaImport[];
  readonly types: JavaType[];
  readonly annotatedMethods: JavaAnnotatedMethod[];
  /** Every identifier that appears anywhere in the file. */
  readonly identifiers: Set<string>;

  constructor(readonly source: SourceFile) {
    this.code = new CodeText(source.content);
    const text = this.code.text;
    const annotated = new AnnotationScanner().scan(this.code);

    this.packageName = /^\s*package\s+([\w.]+)\s*;/m.exec(text)?.[1] ?? "";
    this.identifiers = new Set(text.match(/[A-Za-z_]\w*/g) ?? []);
    this.imports = [...text.matchAll(/^\s*import\s+(static\s+)?([\w.]+?)(\.\*)?\s*;/gm)].map((match) => ({
      name: match[2],
      isWildcard: Boolean(match[3]),
      isStatic: Boolean(match[1]),
    }));
    this.types = this.readTypes(annotated);
    this.annotatedMethods = this.readAnnotatedMethods(annotated);
  }

  /** The type the file is named after (the first one declared). */
  get primaryType(): JavaType | undefined {
    return this.types[0];
  }

  get qualifiedTypeNames(): string[] {
    return this.types.map((type) => (this.packageName ? `${this.packageName}.${type.name}` : type.name));
  }

  /** The innermost type declared before the given offset. */
  typeAt(offset: number): JavaType | null {
    let owner: JavaType | null = null;
    for (const type of this.types) if (type.offset <= offset) owner = type;
    return owner;
  }

  private readTypes(annotated: AnnotatedDeclaration[]): JavaType[] {
    const types: JavaType[] = [];
    for (const match of this.code.matches(TYPE_DECLARATION)) {
      const headerEnd = this.code.text.indexOf("{", match.index);
      if (headerEnd === -1) continue;
      const header = this.code.text.slice(match.index, headerEnd).replace(/<[^<>]*(?:<[^<>]*>[^<>]*)*>/g, "");
      const lineStart = this.code.text.lastIndexOf("\n", match.index) + 1;
      const modifiers = this.code.text.slice(lineStart, match.index);
      const declaration = annotated.find(
        (candidate) => candidate.offset <= match.index && match.index < candidate.offset + candidate.declaration.length,
      );

      types.push({
        name: match[2],
        kind: match[1] as JavaType["kind"],
        isAbstract: /\babstract\b/.test(modifiers),
        offset: match.index,
        line: this.code.lineAt(match.index),
        superTypes: this.readSuperTypes(header),
        annotations: declaration?.annotations ?? [],
      });
    }
    return types;
  }

  private readSuperTypes(header: string): string[] {
    const listed = [
      /\bextends\s+([\w.,\s]+?)(?=\bimplements\b|\bpermits\b|$)/.exec(header)?.[1] ?? "",
      /\bimplements\s+([\w.,\s]+?)(?=\bpermits\b|$)/.exec(header)?.[1] ?? "",
    ];
    return listed
      .join(",")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
  }

  private readAnnotatedMethods(annotated: AnnotatedDeclaration[]): JavaAnnotatedMethod[] {
    const methods: JavaAnnotatedMethod[] = [];
    for (const { annotations, declaration, offset } of annotated) {
      const isType = /(?<![.\w@])(class|interface|enum|record)\s+[A-Z]\w*/.test(declaration);
      const signature = /([A-Za-z_]\w*)\s*\(/.exec(declaration);
      if (isType || !signature) continue;
      if (declaration.slice(0, signature.index).includes("=")) continue; // a field with an initializer

      const nameOffset = offset + signature.index;
      methods.push({
        name: signature[1],
        line: this.code.lineAt(nameOffset),
        annotations,
        owner: this.typeAt(nameOffset),
      });
    }
    return methods;
  }
}
