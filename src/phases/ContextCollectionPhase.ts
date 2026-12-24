import type { ContextCollector } from "../context/ContextCollector";
import type { EntrypointCatalog } from "../discovery/EntrypointCatalog";
import type { Entrypoint } from "../domain/Entrypoint";
import type { EntrypointContext } from "../domain/EntrypointContext";
import { Phase } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";
import { settleAll } from "../pipeline/settleAll";
import { LanguageDetectionPhase } from "./LanguageDetectionPhase";

/** An entrypoint that could not be analyzed, and why. Listed in the report. */
export interface NotAnalyzedEntrypoint {
  entrypoint: Entrypoint;
  reason: string;
}

export class CollectedContexts {
  constructor(
    readonly contexts: EntrypointContext[],
    /** Entrypoints whose context is too large for the analyzer, or could not be collected. */
    readonly skipped: NotAnalyzedEntrypoint[],
  ) {}

  contextOf(entrypointId: string): EntrypointContext | undefined {
    return this.contexts.find((context) => context.entrypoint.id === entrypointId);
  }
}

/** Phase 3: gathers, for every entrypoint, all the code that is relevant for it. */
export class ContextCollectionPhase extends Phase<EntrypointCatalog, CollectedContexts> {
  readonly name = "Context collection";

  constructor(
    private readonly collector: ContextCollector,
    /** A context larger than this is not analyzed: the entrypoint is skipped and flagged. */
    private readonly maxContextTokens: number,
  ) {
    super();
  }

  async run(catalog: EntrypointCatalog, run: RunContext): Promise<CollectedContexts> {
    const codebase = run.outputs.of(LanguageDetectionPhase);
    const work = run.trackWork("entrypoints", catalog.entrypoints.length);
    const outcomes = await settleAll(catalog.entrypoints, work, (entrypoint) =>
      this.collector.collect(entrypoint, codebase, run),
    );

    const contexts: EntrypointContext[] = [];
    const skipped: NotAnalyzedEntrypoint[] = [];
    for (const outcome of outcomes) {
      if (!outcome.succeeded) {
        skipped.push({ entrypoint: outcome.item, reason: `The context could not be collected: ${outcome.error}` });
      } else if (outcome.result.estimatedTokens > this.maxContextTokens) {
        const size = `about ${outcome.result.estimatedTokens} tokens in ${outcome.result.files.length} files`;
        skipped.push({ entrypoint: outcome.item, reason: `The context is too large (${size}; the limit is ${this.maxContextTokens}).` });
        run.step(`Skipped ${outcome.item.id} ${outcome.item.name}: context too large (${size}).`);
      } else {
        contexts.push(outcome.result);
      }
    }
    return new CollectedContexts(contexts, skipped);
  }

  summarize({ contexts, skipped }: CollectedContexts): string {
    const fileCounts = contexts.map((context) => context.files.length);
    const average = fileCounts.length ? (fileCounts.reduce((sum, count) => sum + count, 0) / fileCounts.length).toFixed(1) : "0";
    return `${contexts.length} contexts (${average} files on average), ${skipped.length} skipped`;
  }
}
