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
  if (!lines || startLine === null || !Number.isInteger(startLine) || startLine < 1 || startLine > lines.length) return null;

  const endLine = Math.min(Math.max(Math.trunc(location.endLine ?? startLine), startLine), lines.length);
  const lastMarked = Math.min(endLine, startLine + MAX_MARKED_LINES - 1);
  const first = Math.max(1, startLine - LINES_AROUND);
  const last = lastMarked < endLine ? lastMarked : Math.min(lines.length, endLine + LINES_AROUND);

  const excerpt: CodeLine[] = [];
  for (let number = first; number <= last; number++) {
    const text = lines[number - 1].replace(/\r$/, "");
    excerpt.push({
      number,
      text: text.length > MAX_LINE_LENGTH ? `${text.slice(0, MAX_LINE_LENGTH)}…` : text,
      marked: number >= startLine && number <= lastMarked,
    });
  }
  return { lines: excerpt, cutBeforeLine: lastMarked < endLine ? endLine : null };
}
