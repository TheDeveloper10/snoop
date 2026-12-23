import type { ContextScoutAgent } from "../agents/ContextScoutAgent";
import type { Codebase } from "../domain/Codebase";
import type { Entrypoint } from "../domain/Entrypoint";
import type { ContextFile, EntrypointContext } from "../domain/EntrypointContext";
import type { RunContext } from "../pipeline/RunContext";
import { ContextCollector } from "./ContextCollector";

/** The scout picks from a list of paths; a list longer than this costs more than it helps. */
const MAX_PATHS_OFFERED = 1500;

/**
 * Lets the scout agent complete a context that another collector started.
 *
 * The scout reads the collected code and names project files that are still missing
 * (implementations behind dependency injection, middleware, config). The first collector
 * then adds what those files directly depend on, and the scout looks again, for a few rounds.
 *
 * The scout can only improve a context: additions that would make it too large to analyze are undone.
 *
 * "Hybrid" collection is this class on top of the import graph; "LLM" collection is
 * this class on top of the entry file alone.
 */
export class ScoutAssistedContextCollector extends ContextCollector {
  constructor(
    private readonly firstCollector: ContextCollector,
    private readonly scout: ContextScoutAgent,
    private readonly maxRounds: number,
    private readonly maxContextTokens: number,
  ) {
    super();
  }

  async collect(entrypoint: Entrypoint, codebase: Codebase, run: RunContext): Promise<EntrypointContext> {
    const context = await this.firstCollector.collect(entrypoint, codebase, run);

    for (let round = 1; round <= this.maxRounds; round++) {
      if (context.estimatedTokens > this.maxContextTokens) break; // too large to analyze anyway
      const otherProjectFiles = this.pathsToOffer(context, codebase);
      if (otherProjectFiles.length === 0) break;

      const pathsBeforeRound = context.paths;
      let addedFiles: ContextFile[];
      try {
        const answer = await this.scout.run({ context, otherProjectFiles }, `${entrypoint.id} round ${round}`, run);
        addedFiles = this.addMissingFiles(context, answer.missingFiles, codebase);
      } catch (error) {
        // The context from the first collector is still good; the scout only improves it.
        run.step(`Context scout failed for ${entrypoint.id}: ${error instanceof Error ? error.message : error}`);
        break;
      }
      if (addedFiles.length === 0) break;
      this.firstCollector.extend(context, addedFiles, codebase);

      if (context.estimatedTokens > this.maxContextTokens) {
        context.keepOnly(pathsBeforeRound);
        run.step(`Context scout additions for ${entrypoint.id} were undone: they made the context too large.`);
        break;
      }
    }
    return context;
  }

  extend(context: EntrypointContext, addedFiles: ContextFile[], codebase: Codebase): void {
    this.firstCollector.extend(context, addedFiles, codebase);
  }

  private addMissingFiles(
    context: EntrypointContext,
    missingFiles: Array<{ path: string; reason: string }>,
    codebase: Codebase,
  ): ContextFile[] {
    const added: ContextFile[] = [];
    for (const { path, reason } of missingFiles) {
      const file = codebase.fileAt(path);
      if (!file || file.isTest) continue; // the model invented a path or picked a test
      const contextFile: ContextFile = { file, depth: 1, reason, addedBy: "llm" };
      if (context.add(contextFile)) added.push(contextFile);
    }
    return added;
  }

  /** Paths of files that are not collected yet, the ones closest to the entrypoint's folder first. */
  private pathsToOffer(context: EntrypointContext, codebase: Codebase): string[] {
    const entryFolders = context.entrypoint.file.split("/").slice(0, -1);
    const sharedFolders = (path: string) => {
      const folders = path.split("/");
      let shared = 0;
      while (shared < entryFolders.length && folders[shared] === entryFolders[shared]) shared++;
      return shared;
    };

    return codebase.files
      .filter((file) => !file.isTest && !context.has(file))
      .map((file) => file.path)
      .sort((left, right) => sharedFolders(right) - sharedFolders(left) || left.localeCompare(right))
      .slice(0, MAX_PATHS_OFFERED);
  }
}
