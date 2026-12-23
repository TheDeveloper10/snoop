import { BlankingCopy, CodeSyntax } from "../shared/CodeText";

const OPENING_TAG = /<\?(?:php\b|=|(?=\s))/g;
const HEREDOC_START = /<<<[ \t]*(["']?)([A-Za-z_]\w*)\1[^\n]*\n/y;

/**
 * PHP differs from the C-style languages in four ways:
 * - only the text between `<?php` and `?>` is code, the rest of a file is HTML;
 * - `#` starts a comment too (but `#[` starts an attribute);
 * - every string can span several lines;
 * - heredocs (`<<<SQL ... SQL`) are strings without quotes.
 */
export class PhpSyntax extends CodeSyntax {
  /** Blanks HTML, comments and the bodies of heredocs. */
  override blankOutNonCode(source: string): string {
    const copy = new BlankingCopy(source);
    let offset = 0;
    while (offset < source.length) {
      OPENING_TAG.lastIndex = offset;
      const tag = OPENING_TAG.exec(source);
      copy.blankOut(offset, tag ? tag.index : source.length); // HTML
      if (!tag) break;
      offset = this.blankOutCommentsOfBlock(source, OPENING_TAG.lastIndex, copy);
    }
    return copy.toString();
  }

  /** In PHP a line break does not end a string. */
  override endOfString(text: string, start: number): number {
    const quote = text[start];
    for (let offset = start + 1; offset < text.length; offset++) {
      if (text[offset] === "\\") offset++;
      else if (text[offset] === quote) return offset + 1;
    }
    return text.length;
  }

  /** Works through one `<?php ... ?>` block. Returns the offset after its `?>`. */
  private blankOutCommentsOfBlock(source: string, start: number, copy: BlankingCopy): number {
    let offset = start;
    while (offset < source.length) {
      const character = source[offset];
      const next = source[offset + 1];

      if (character === "?" && next === ">") return offset + 2;

      const isLineComment = (character === "/" && next === "/") || (character === "#" && next !== "[");
      if (isLineComment) {
        const commentEnd = this.endOfLineComment(source, offset);
        copy.blankOut(offset, commentEnd);
        offset = commentEnd;
      } else if (character === "/" && next === "*") {
        const close = source.indexOf("*/", offset + 2);
        const commentEnd = close === -1 ? source.length : close + 2;
        copy.blankOut(offset, commentEnd);
        offset = commentEnd;
      } else if (character === '"' || character === "'" || character === "`") {
        offset = this.endOfString(source, offset);
      } else if (character === "<" && source.startsWith("<<<", offset)) {
        offset = this.blankOutHeredoc(source, offset, copy);
      } else {
        offset++;
      }
    }
    return offset;
  }

  /** A line comment ends at the line break, or at a `?>` on the same line. */
  private endOfLineComment(source: string, start: number): number {
    const lineBreak = source.indexOf("\n", start);
    const lineEnd = lineBreak === -1 ? source.length : lineBreak;
    const closingTag = source.indexOf("?>", start);
    return closingTag !== -1 && closingTag < lineEnd ? closingTag : lineEnd;
  }

  /** Blanks the text of a heredoc (it may hold quotes and brackets that are not code). Returns the offset after it. */
  private blankOutHeredoc(source: string, start: number, copy: BlankingCopy): number {
    HEREDOC_START.lastIndex = start;
    const opening = HEREDOC_START.exec(source);
    if (!opening) return start + 3; // "<<<" that starts no heredoc

    const bodyStart = HEREDOC_START.lastIndex;
    const closing = new RegExp(`^[ \\t]*${opening[2]}\\b`, "m");
    const closingMatch = closing.exec(source.slice(bodyStart));
    const bodyEnd = closingMatch ? bodyStart + closingMatch.index : source.length;
    copy.blankOut(bodyStart, bodyEnd);
    return closingMatch ? bodyEnd + closingMatch[0].length : source.length;
  }
}
