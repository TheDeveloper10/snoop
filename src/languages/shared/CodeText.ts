const OPENING_BRACKETS = "([{";
const CLOSING_BRACKETS = ")]}";
const QUOTES = "\"'`";

/** Copies a text while replacing chosen stretches by spaces. Line breaks are kept, so offsets and line numbers stay the same. */
export class BlankingCopy {
  private readonly pieces: string[] = [];
  private keptFrom = 0;

  constructor(private readonly source: string) {}

  /** Blanks the characters from `from` up to (not including) `until`. Calls must go from left to right. */
  blankOut(from: number, until: number): void {
    this.pieces.push(this.source.slice(this.keptFrom, from), this.source.slice(from, until).replace(/[^\n]/g, " "));
    this.keptFrom = until;
  }

  toString(): string {
    return this.pieces.join("") + this.source.slice(this.keptFrom);
  }
}

/**
 * How a language writes comments and strings.
 * This one fits the languages with C-style comments: Go, Java, JavaScript, TypeScript.
 * A language that differs extends it (see PhpSyntax).
 */
export class CodeSyntax {
  /** Returns the source with everything that is not code (the comments) replaced by spaces. */
  blankOutNonCode(source: string): string {
    const copy = new BlankingCopy(source);
    let offset = 0;
    while (offset < source.length) {
      const character = source[offset];
      if (character === "/" && source[offset + 1] === "/") {
        const lineEnd = source.indexOf("\n", offset);
        const commentEnd = lineEnd === -1 ? source.length : lineEnd;
        copy.blankOut(offset, commentEnd);
        offset = commentEnd;
      } else if (character === "/" && source[offset + 1] === "*") {
        const close = source.indexOf("*/", offset + 2);
        const commentEnd = close === -1 ? source.length : close + 2;
        copy.blankOut(offset, commentEnd);
        offset = commentEnd;
      } else if (QUOTES.includes(character)) {
        offset = this.endOfString(source, offset); // "//" inside a string is not a comment
      } else {
        offset++;
      }
    }
    return copy.toString();
  }

  /** Offset just after the string literal that starts at `start`. */
  endOfString(text: string, start: number): number {
    const quote = text[start];
    const isMultiLine = quote === "`";
    for (let offset = start + 1; offset < text.length; offset++) {
      const character = text[offset];
      if (character === "\\") offset++;
      else if (character === quote) return offset + 1;
      else if (character === "\n" && !isMultiLine) return offset; // unterminated: an apostrophe, not a string
    }
    return text.length;
  }
}

/**
 * Source code with its comments blanked out, plus the helpers the language rules need
 * to read it: line numbers, bracket matching and call arguments.
 *
 * Comments are replaced by spaces (not removed), so every offset and line number
 * still points at the same place as in the original file.
 */
export class CodeText {
  readonly text: string;
  private readonly lineStarts: number[] = [0];

  constructor(
    source: string,
    private readonly syntax = new CodeSyntax(),
  ) {
    this.text = syntax.blankOutNonCode(source);
    for (let offset = this.text.indexOf("\n"); offset !== -1; offset = this.text.indexOf("\n", offset + 1)) {
      this.lineStarts.push(offset + 1);
    }
  }

  /** 1-based line number of a character offset. */
  lineAt(offset: number): number {
    let low = 0;
    let high = this.lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.lineStarts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  }

  /** All matches of a pattern, which must have the "g" flag. */
  matches(pattern: RegExp): RegExpExecArray[] {
    return [...this.text.matchAll(pattern)] as RegExpExecArray[];
  }

  /** Offset of the bracket that closes the one at `openOffset`, or -1 when the code is unbalanced. */
  closingBracket(openOffset: number): number {
    let depth = 0;
    for (let offset = openOffset; offset < this.text.length; offset++) {
      const character = this.text[offset];
      if (QUOTES.includes(character)) {
        offset = this.syntax.endOfString(this.text, offset) - 1;
      } else if (OPENING_BRACKETS.includes(character)) {
        depth++;
      } else if (CLOSING_BRACKETS.includes(character)) {
        depth--;
        if (depth === 0) return offset;
      }
    }
    return -1;
  }

  /** The arguments of the call whose "(" is at `openOffset`, split on top-level commas. */
  callArguments(openOffset: number): string[] {
    const closeOffset = this.closingBracket(openOffset);
    if (closeOffset === -1) return [];

    const callArguments: string[] = [];
    let depth = 0;
    let argumentStart = openOffset + 1;
    for (let offset = openOffset + 1; offset < closeOffset; offset++) {
      const character = this.text[offset];
      if (QUOTES.includes(character)) {
        offset = this.syntax.endOfString(this.text, offset) - 1;
      } else if (OPENING_BRACKETS.includes(character)) {
        depth++;
      } else if (CLOSING_BRACKETS.includes(character)) {
        depth--;
      } else if (character === "," && depth === 0) {
        callArguments.push(this.text.slice(argumentStart, offset).trim());
        argumentStart = offset + 1;
      }
    }
    const last = this.text.slice(argumentStart, closeOffset).trim();
    if (last) callArguments.push(last);
    return callArguments;
  }
}

/** Joins URL path pieces: ("/api/", "users") -> "/api/users". */
export function joinRoutePath(...pieces: string[]): string {
  const joined = pieces
    .map((piece) => piece.trim().replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/");
  return `/${joined}`;
}

/** The text inside the first string literal of a snippet, or null. */
export function firstStringLiteral(snippet: string): string | null {
  const match = /(["'`])((?:\\.|(?!\1).)*)\1/.exec(snippet);
  return match ? match[2] : null;
}
