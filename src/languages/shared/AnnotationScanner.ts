import type { CodeText } from "./CodeText";

/** A Java annotation or a TypeScript decorator, e.g. `@GetMapping("/users")`. */
export interface Annotation {
  /** Name without "@" and without package, e.g. "GetMapping". */
  name: string;
  /** Text between the parentheses, "" when there are none. */
  arguments: string;
}

/** A class, method or field together with the annotations written in front of it. */
export interface AnnotatedDeclaration {
  annotations: Annotation[];
  /** The code after the annotations, up to the first "{" or ";". */
  declaration: string;
  /** Offset where `declaration` starts. */
  offset: number;
}

const MAX_DECLARATION_LENGTH = 400;

/** Finds annotated declarations. Java annotations and TypeScript decorators share one syntax. */
export class AnnotationScanner {
  scan(code: CodeText): AnnotatedDeclaration[] {
    const text = code.text;
    const declarations: AnnotatedDeclaration[] = [];
    const annotationStart = /@([A-Za-z_][\w.]*)/g;
    let pending: Annotation[] = [];

    for (let match = annotationStart.exec(text); match; match = annotationStart.exec(text)) {
      const characterBefore = text[match.index - 1] ?? "\n";
      if (/[\w"'`.]/.test(characterBefore)) continue; // an e-mail address or a string, not an annotation

      let cursor = annotationStart.lastIndex;
      let annotationArguments = "";
      if (text[cursor] === "(") {
        const close = code.closingBracket(cursor);
        if (close === -1) break;
        annotationArguments = text.slice(cursor + 1, close);
        cursor = close + 1;
      }
      pending.push({ name: match[1].split(".").pop()!, arguments: annotationArguments });

      const next = this.skipWhitespace(text, cursor);
      annotationStart.lastIndex = next;
      if (text[next] === "@") continue; // more annotations on the same declaration

      declarations.push({ annotations: pending, declaration: this.readDeclaration(text, next), offset: next });
      pending = [];
    }
    return declarations;
  }

  private skipWhitespace(text: string, from: number): number {
    let offset = from;
    while (offset < text.length && /\s/.test(text[offset])) offset++;
    return offset;
  }

  private readDeclaration(text: string, from: number): string {
    const window = text.slice(from, from + MAX_DECLARATION_LENGTH);
    const end = window.search(/[{;]/);
    return end === -1 ? window : window.slice(0, end);
  }
}

export function findAnnotation(annotations: Annotation[], ...names: string[]): Annotation | undefined {
  return annotations.find((annotation) => names.includes(annotation.name));
}
