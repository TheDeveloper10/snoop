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

/** A database layer that is not analyzed on its own, because its code is analyzed as part of other entrypoints. */
export interface CoveredEntrypoint {
  entrypoint: Entrypoint;
  /** Ids of the entrypoints whose context holds the file of this one. */
  coveredBy: string[];
}

export class CollectedContexts {
  constructor(
    readonly contexts: EntrypointContext[],
    /** Entrypoints whose context is too large for the analyzer, or could not be collected. */
    readonly skipped: NotAnalyzedEntrypoint[],
    readonly covered: CoveredEntrypoint[] = [],
  ) {}

  contextOf(entrypointId: string): EntrypointContext | undefined {
    return this.contexts.find((context) => context.entrypoint.id === entrypointId);
  }
}

/**
 * Phase 3: gathers, for every entrypoint, all the code that is relevant for it.
 *
 * A "database" entrypoint is a repository or model class. Its context holds the class and what it
 * uses, but not the code that calls it. When a route or command already reaches the class, that
 * context is the better one to analyze: it shows the callers, with their login and permission checks.
 * The class is then not analyzed a second time on its own.
 */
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
    const collected = new CollectedContexts([], [], []);

    const collect = async (entrypoints: Entrypoint[]): Promise<void> => {
      const outcomes = await settleAll(entrypoints, work, (entrypoint) => this.collector.collect(entrypoint, codebase, run));
      for (const outcome of outcomes) {
        if (!outcome.succeeded) {
          collected.skipped.push({ entrypoint: outcome.item, reason: `The context could not be collected: ${outcome.error}` });
        } else if (outcome.result.estimatedTokens > this.maxContextTokens) {
          const size = `about ${outcome.result.estimatedTokens} tokens in ${outcome.result.files.length} files`;
          collected.skipped.push({ entrypoint: outcome.item, reason: `The context is too large (${size}; the limit is ${this.maxContextTokens}).` });
          run.step(`Skipped ${outcome.item.id} ${outcome.item.name}: context too large (${size}).`);
        } else {
          collected.contexts.push(outcome.result);
        }
      }
    };

    const isDatabaseLayer = (entrypoint: Entrypoint) => entrypoint.kind === "database";
    await collect(catalog.entrypoints.filter((entrypoint) => !isDatabaseLayer(entrypoint)));

    const reachedFrom = this.filesReachedFrom(collected.contexts);
    const notReached: Entrypoint[] = [];
    for (const entrypoint of catalog.entrypoints.filter(isDatabaseLayer)) {
      const coveredBy = reachedFrom.get(entrypoint.file);
      if (coveredBy) {
        collected.covered.push({ entrypoint, coveredBy });
        work.itemSucceeded();
      } else {
        notReached.push(entrypoint);
      }
    }
    if (collected.covered.length > 0) {
      run.step(`${collected.covered.length} database layers are analyzed as part of the entrypoints that reach them, not on their own.`);
    }
    await collect(notReached);

    // Back in the order of the catalog, so the result does not depend on which group was collected first.
    const position = new Map(catalog.entrypoints.map((entrypoint, index) => [entrypoint.id, index]));
    const inCatalogOrder = (left: Entrypoint, right: Entrypoint) => position.get(left.id)! - position.get(right.id)!;
    collected.contexts.sort((left, right) => inCatalogOrder(left.entrypoint, right.entrypoint));
    collected.skipped.sort((left, right) => inCatalogOrder(left.entrypoint, right.entrypoint));
    return collected;
  }

  /** File path -> ids of the entrypoints whose context holds that file. */
  private filesReachedFrom(contexts: EntrypointContext[]): Map<string, string[]> {
    const reachedFrom = new Map<string, string[]>();
    for (const context of contexts) {
      for (const { file } of context.files) reachedFrom.set(file.path, [...(reachedFrom.get(file.path) ?? []), context.entrypoint.id]);
    }
    return reachedFrom;
  }

  summarize({ contexts, skipped, covered }: CollectedContexts): string {
    const fileCounts = contexts.map((context) => context.files.length);
    const average = fileCounts.length ? (fileCounts.reduce((sum, count) => sum + count, 0) / fileCounts.length).toFixed(1) : "0";
    const coveredNote = covered.length ? `, ${covered.length} database layers covered by other entrypoints` : "";
    return `${contexts.length} contexts (${average} files on average), ${skipped.length} skipped${coveredNote}`;
  }
}
