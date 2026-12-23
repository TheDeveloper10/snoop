import type { Annotation } from "../shared/AnnotationScanner";
import type { CodeText } from "../shared/CodeText";

/** The attributes written in front of one class, method or function. */
export interface PhpAttributedDeclaration {
  annotations: Annotation[];
  /** Offset where the declaration starts, after its attributes. */
  offset: number;
}

interface AttributeBlock {
  start: number;
  end: number;
  annotations: Annotation[];
}

const DOCBLOCK = /\/\*\*[\s\S]*?\*\//g;
const DOCBLOCK_ANNOTATION = /@([A-Z][\w\\]*)\s*\(/g;

/**
 * Finds what frameworks read from in front of a declaration:
 * - PHP 8 attributes:      #[Route('/users', methods: ['GET'])]
 * - docblock annotations:  @Route("/users", methods={"GET"})   (older Symfony and Doctrine code)
 *
 * Docblock annotations are the one kind of comment that changes what the code does,
 * so they are read from the original source, where comments are not blanked yet.
 */
export class PhpAttributeScanner {
  scan(source: string, code: CodeText): PhpAttributedDeclaration[] {
    const blocks = [...this.attributeGroups(code), ...this.docblocks(source, code)].sort((left, right) => left.start - right.start);

    const declarations: PhpAttributedDeclaration[] = [];
    let pending: Annotation[] = [];
    blocks.forEach((block, index) => {
      pending.push(...block.annotations);
      const next = blocks[index + 1];
      const moreFollow = next !== undefined && code.text.slice(block.end, next.start).trim() === "";
      if (moreFollow) return; // several blocks in front of the same declaration

      const gap = /^\s*/.exec(code.text.slice(block.end))![0].length;
      declarations.push({ annotations: pending, offset: block.end + gap });
      pending = [];
    });
    return declarations;
  }

  /** `#[A, B(1)]` */
  private attributeGroups(code: CodeText): AttributeBlock[] {
    const groups: AttributeBlock[] = [];
    for (const match of code.matches(/#\[/g)) {
      const open = match.index + 1;
      const close = code.closingBracket(open);
      if (close === -1) continue;

      const annotations: Annotation[] = [];
      for (const attribute of code.callArguments(open)) {
        const parsed = /^\\?([\w\\]+)\s*(?:\(([\s\S]*)\))?$/.exec(attribute);
        if (parsed) annotations.push({ name: parsed[1].split("\\").pop()!, arguments: parsed[2] ?? "" });
      }
      // No attribute inside: "#[" was part of a string, e.g. the regular expression '#[a-z]+#'.
      if (annotations.length > 0) groups.push({ start: match.index, end: close + 1, annotations });
    }
    return groups;
  }

  private docblocks(source: string, code: CodeText): AttributeBlock[] {
    const blocks: AttributeBlock[] = [];
    for (const match of source.matchAll(DOCBLOCK)) {
      const end = match.index + match[0].length;
      const isComment = code.text.slice(match.index, end).trim() === ""; // otherwise it is text inside a string
      if (!isComment) continue;

      const annotations = this.annotationsOf(match[0]);
      if (annotations.length > 0) blocks.push({ start: match.index, end, annotations });
    }
    return blocks;
  }

  private annotationsOf(docblock: string): Annotation[] {
    const annotations: Annotation[] = [];
    for (const match of docblock.matchAll(DOCBLOCK_ANNOTATION)) {
      const open = match.index + match[0].length - 1;
      const close = this.closingParenthesis(docblock, open);
      if (close === -1) continue;
      const withoutStars = docblock.slice(open + 1, close).replace(/^\s*\*/gm, "");
      annotations.push({ name: match[1].split("\\").pop()!, arguments: withoutStars });
    }
    return annotations;
  }

  private closingParenthesis(text: string, open: number): number {
    let depth = 0;
    for (let offset = open; offset < text.length; offset++) {
      if (text[offset] === "(") depth++;
      else if (text[offset] === ")" && --depth === 0) return offset;
    }
    return -1;
  }
}
