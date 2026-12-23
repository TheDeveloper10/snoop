import type { Entrypoint } from "./Entrypoint";
import type { SourceFile } from "./SourceFile";

/** Why a file is part of an entrypoint's context. */
export interface ContextFile {
  file: SourceFile;
  /** Number of hops from the entrypoint file (0 = the entrypoint file itself). */
  depth: number;
  /** Short explanation, e.g. "imported by src/routes/users.ts". */
  reason: string;
  /** The deterministic import graph or the scout agent. */
  addedBy: "rules" | "llm";
}

/** One entrypoint together with all the code that is relevant for it. */
export class EntrypointContext {
  private readonly included = new Map<string, ContextFile>();

  constructor(readonly entrypoint: Entrypoint) {}

  /** Adds a file once; the first (closest) reason wins. Returns false when it was already there. */
  add(contextFile: ContextFile): boolean {
    if (this.included.has(contextFile.file.path)) return false;
    this.included.set(contextFile.file.path, contextFile);
    return true;
  }

  has(file: SourceFile): boolean {
    return this.included.has(file.path);
  }

  /** Paths of all files, to restore this state later with `keepOnly`. */
  get paths(): Set<string> {
    return new Set(this.included.keys());
  }

  /** Removes every file whose path is not in the given set. */
  keepOnly(paths: Set<string>): void {
    for (const path of this.included.keys()) if (!paths.has(path)) this.included.delete(path);
  }

  /** Closest files first, so a reader meets the entrypoint before its dependencies. */
  get files(): ContextFile[] {
    return [...this.included.values()].sort(
      (left, right) => left.depth - right.depth || left.file.path.localeCompare(right.file.path),
    );
  }

  get estimatedTokens(): number {
    let total = 0;
    for (const { file } of this.included.values()) total += file.estimatedTokens;
    return total;
  }

  toJSON(): object {
    return {
      entrypointId: this.entrypoint.id,
      estimatedTokens: this.estimatedTokens,
      files: this.files.map(({ file, depth, reason, addedBy }) => ({ path: file.path, depth, reason, addedBy })),
    };
  }
}
