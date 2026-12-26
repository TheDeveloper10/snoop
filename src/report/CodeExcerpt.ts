import type { Codebase } from "../domain/Codebase";
import type { FindingLocation } from "../domain/Finding";

/** Lines shown before and after the faulty code, so a reader sees where it sits. */
const LINES_AROUND = 2;
/** A finding that points at a whole long function is cut: the report is not a copy of the code. */
const MAX_MARKED_LINES = 30;
/** Generated and minified files have lines of many thousand characters. */
const MAX_LINE_LENGTH = 240;

export interface CodeLine {
  /** 1-based, as in the file. */
  number: number;
  text: string;
  /** True for the lines the finding points at, false for the lines around them. */
  marked: boolean;
}

/** The lines of code a finding points at, with a few lines around them. */
export interface CodeExcerpt {
  lines: CodeLine[];
  /** Set when the faulty code is longer than what is shown: the line it really ends at. */
  cutBeforeLine: number | null;
}

/**
 * Returns null when there is nothing to show: the finding has no line, names a file that was
 * not loaded, or names a line the file does not have (models do get line numbers wrong).
 */
export function excerptOf(location: FindingLocation, codebase: Codebase): CodeExcerpt | null {
  const lines = codebase.fileAt(location.file)?.lines;
  const { startLine } = location;
  if (!lines || startLine === null || !Number.isInteger(startLine) || startLine < 1) return null;
  // A file that ends with a line break has no line after it, although splitting the text gives an empty one.
  const lineCount = lines.at(-1) === "" ? lines.length - 1 : lines.length;
  if (startLine > lineCount) return null;

  const endLine = Math.min(Math.max(Math.trunc(location.endLine ?? startLine), startLine), lineCount);
  const lastMarked = Math.min(endLine, startLine + MAX_MARKED_LINES - 1);
  const first = Math.max(1, startLine - LINES_AROUND);
  const last = lastMarked < endLine ? lastMarked : Math.min(lineCount, endLine + LINES_AROUND);

  const excerpt: CodeLine[] = [];
  for (let number = first; number <= last; number++) {
    excerpt.push({ number, text: shortened(lines[number - 1].replace(/\r$/, "")), marked: number >= startLine && number <= lastMarked });
  }
  return { lines: excerpt, cutBeforeLine: lastMarked < endLine ? endLine : null };
}

function shortened(line: string): string {
  if (line.length <= MAX_LINE_LENGTH) return line;
  // A character outside the basic plane is two code units; a cut between them would leave half a character.
  const lastKept = line.charCodeAt(MAX_LINE_LENGTH - 1);
  const isFirstHalf = lastKept >= 0xd800 && lastKept <= 0xdbff;
  return `${line.slice(0, isFirstHalf ? MAX_LINE_LENGTH - 1 : MAX_LINE_LENGTH)}…`;
}
