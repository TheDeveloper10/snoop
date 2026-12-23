import { createHash } from "node:crypto";

/** "code" files are analyzed; "supporting" files (config, schemas, manifests) can only be pulled in as context. */
export type FileRole = "code" | "supporting";

/** Rough rule of thumb used everywhere a token budget is checked: one token is about four characters. */
const CHARACTERS_PER_TOKEN = 4;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARACTERS_PER_TOKEN);
}

/** One file of the analyzed codebase, loaded into memory. */
export class SourceFile {
  private cachedLines: string[] | null = null;

  constructor(
    /** Path shown to people and models. Unique in the codebase, always with forward slashes. */
    readonly path: string,
    /** Absolute path on disk, with forward slashes. */
    readonly absolutePath: string,
    readonly language: string,
    readonly role: FileRole,
    readonly isTest: boolean,
    readonly content: string,
  ) {}

  get lines(): string[] {
    this.cachedLines ??= this.content.split("\n");
    return this.cachedLines;
  }

  get estimatedTokens(): number {
    return estimateTokens(this.content);
  }

  /** Directory of the file on disk, with forward slashes. */
  get directory(): string {
    const lastSlash = this.absolutePath.lastIndexOf("/");
    return lastSlash === -1 ? "" : this.absolutePath.slice(0, lastSlash);
  }

  /** Stored phase inputs/outputs reference files instead of copying their content. */
  toJSON(): object {
    return {
      path: this.path,
      language: this.language,
      bytes: this.content.length,
      sha256: createHash("sha256").update(this.content).digest("hex"),
    };
  }
}
