import type { SourceFile } from "./SourceFile";

/** One folder the user passed with --target. */
export interface AnalysisTarget {
  /** Short name used as path prefix when more than one target is analyzed. */
  label: string;
  /** Absolute path on disk, with forward slashes. */
  directory: string;
}

/** How much of the code is written in one language. */
export interface LanguageShare {
  language: string;
  files: number;
  bytes: number;
  /** Share of all code bytes, 0-100. */
  percent: number;
  /** True when deterministic rules exist for this language; otherwise only the scout agent covers it. */
  hasRules: boolean;
}

/** Everything that was loaded from the targets. */
export class Codebase {
  private readonly byPath = new Map<string, SourceFile>();
  private readonly byAbsolutePath = new Map<string, SourceFile>();

  constructor(
    readonly targets: AnalysisTarget[],
    readonly files: SourceFile[],
    readonly languages: LanguageShare[],
  ) {
    for (const file of files) {
      this.byPath.set(file.path, file);
      this.byAbsolutePath.set(file.absolutePath, file);
    }
  }

  /** Production code: the files entrypoints are searched in. */
  get codeFiles(): SourceFile[] {
    return this.files.filter((file) => file.role === "code" && !file.isTest);
  }

  fileAt(path: string): SourceFile | undefined {
    return this.byPath.get(path);
  }

  fileAtAbsolutePath(absolutePath: string): SourceFile | undefined {
    return this.byAbsolutePath.get(absolutePath);
  }

  toJSON(): object {
    return {
      targets: this.targets,
      languages: this.languages,
      fileCount: this.files.length,
      files: this.files,
    };
  }
}
