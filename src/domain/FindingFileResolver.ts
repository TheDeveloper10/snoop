import type { Codebase } from "./Codebase";
import type { SourceFile } from "./SourceFile";

/**
 * Finds the file a finding points at.
 *
 * A model does not always copy a path exactly: it leaves out a folder, writes backslashes or adds
 * a line number. Sometimes it names a file that does not exist. A path that can only mean one file
 * is corrected; a path that fits no file, or more than one, is not resolved.
 */
export class FindingFileResolver {
  /**
   * @param reportedPath the path as the model wrote it
   * @param filesRead    the files the model was given; a path that fits one of them wins
   */
  resolve(reportedPath: string, filesRead: SourceFile[], codebase: Codebase): SourceFile | undefined {
    const exact = codebase.fileAt(reportedPath);
    if (exact) return exact;

    const cleaned = this.clean(reportedPath);
    // "/home/me/shop/src/a.ts" or "c:/work/shop/src/a.ts": the start is outside the analyzed code.
    const startsOutside = /^([a-z]:)?\//.test(cleaned);
    const path = cleaned.replace(/^([a-z]:)?(\.?\/)+/, "");
    if (path === "") return undefined;

    // From the strictest reading of the path to the loosest. Each one must fit exactly one file.
    const readings: Array<(candidate: string) => boolean> = [
      (candidate) => candidate === path,
      // Folders too many at the start. For a file without a folder this is only believed of a path
      // from outside: "config/index.php" does not mean "index.php".
      (candidate) => path.endsWith(`/${candidate}`) && (candidate.includes("/") || startsOutside),
      // Folders missing at the start: "src/a.ts" for "shop/src/a.ts".
      (candidate) => candidate.endsWith(`/${path}`),
      // Folders left out anywhere: "shop/sql/procedures.sql" for "shop/sql/decks/procedures.sql".
      (candidate) => this.isShortened(path, candidate),
    ];

    for (const fits of readings) {
      // The files the model has read are asked first: of two files that fit, it means the one it saw.
      for (const files of [filesRead, codebase.files]) {
        const matches = files.filter((file) => fits(file.path.toLowerCase()));
        if (matches.length === 1) return matches[0];
        if (matches.length > 1) return undefined; // a looser reading would only fit more files
      }
    }
    return undefined;
  }

  /**
   * True when `path` is `candidate` with some folders left out: the file name is the same and every
   * folder that is written is a folder of the candidate, in the same order. A path with other
   * folders ("vendor/lib/auth.php" for "app/helpers/auth.php") names another file.
   */
  private isShortened(path: string, candidate: string): boolean {
    const written = path.split("/");
    const real = candidate.split("/");
    if (written.pop() !== real.pop()) return false;

    let next = 0;
    for (const folder of written) {
      next = real.indexOf(folder, next) + 1;
      if (next === 0) return false;
    }
    return true;
  }

  /**
   * Lower case, forward slashes, and nothing around the path: no quotes and no line numbers.
   * "`Src\\Api\\users.ts:12:5`", "src/api/users.ts#L12-L20" and "src/api/users.ts (lines 12-20)" -> "src/api/users.ts"
   */
  private clean(path: string): string {
    return path
      .trim()
      .replace(/^[`'"]+|[`'"]+$/g, "")
      .replaceAll("\\", "/")
      .replace(/\s*\((lines?\s*)?\d+(\s*-\s*\d+)?\)$/i, "")
      .replace(/#L\d+(-L?\d+)?$/i, "")
      .replace(/(:\d+){1,2}(-\d+)?$/, "")
      .trim()
      .toLowerCase();
  }
}
