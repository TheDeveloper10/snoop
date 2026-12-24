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

    const path = this.normalize(reportedPath);
    if (path === "") return undefined;
    const fileName = path.slice(path.lastIndexOf("/") + 1);

    // From the strictest reading of the path to the loosest. Each one must fit exactly one file.
    const readings: Array<(candidate: string) => boolean> = [
      (candidate) => candidate === path,
      // A folder too many at the start ("/home/me/shop/src/a.ts"), or some missing ("src/a.ts" for "shop/src/a.ts").
      (candidate) => path.endsWith(`/${candidate}`) || candidate.endsWith(`/${path}`),
      // A folder left out in the middle: only the file name is still right.
      (candidate) => candidate.slice(candidate.lastIndexOf("/") + 1) === fileName,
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

  /** "./Src\\Api\\users.ts:12-20" -> "src/api/users.ts" */
  private normalize(path: string): string {
    return path
      .trim()
      .replaceAll("\\", "/")
      .replace(/:\d+(-\d+)?$/, "")
      .replace(/^(\.?\/)+/, "")
      .toLowerCase();
  }
}
