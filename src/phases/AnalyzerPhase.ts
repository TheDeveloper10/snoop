import type { AnalyzerAgent, AnalyzerAnswer } from "../agents/AnalyzerAgent";
import type { Entrypoint } from "../domain/Entrypoint";
import { normalizeSeverity, type CandidateFinding } from "../domain/Finding";
import { StreamingPhase } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";
import { settleAll } from "../pipeline/settleAll";
import type { CollectedContexts, NotAnalyzedEntrypoint } from "./ContextCollectionPhase";

/** What the analyzer reported for one entrypoint. */
export interface EntrypointAnalysis {
  entrypointId: string;
  findings: CandidateFinding[];
}

export interface AnalyzerReport {
  analyses: EntrypointAnalysis[];
  /** Entrypoints for which the analyzer agent failed. Listed in the report. */
  failed: NotAnalyzedEntrypoint[];
}

/**
 * Phase 4: one analyzer agent per entrypoint looks for bugs and vulnerabilities.
 * Every finished analysis is handed over at once, so the next phase can start on it right away.
 */
export class AnalyzerPhase extends StreamingPhase<CollectedContexts, EntrypointAnalysis, AnalyzerReport> {
  readonly name = "Analyzer";

  constructor(private readonly analyzer: AnalyzerAgent) {
    super();
  }

  async runAndHandOver(
    { contexts }: CollectedContexts,
    run: RunContext,
    handOver: (analysis: EntrypointAnalysis) => void,
  ): Promise<AnalyzerReport> {
    const work = run.trackWork("entrypoints", contexts.length);
    const outcomes = await settleAll(contexts, work, async (context) => {
      const answer = await this.analyzer.run(context, context.entrypoint.id, run);
      const analysis = this.toAnalysis(context.entrypoint, answer);
      handOver(analysis);
      return analysis;
    });

    // When no entrypoint could be analyzed, something basic is wrong (key, model name, credits).
    // An empty report would look like "no problems found", so the run stops instead.
    const firstFailure = outcomes.find((outcome) => !outcome.succeeded);
    if (firstFailure && !firstFailure.succeeded && outcomes.every((outcome) => !outcome.succeeded)) {
      throw new Error(`The analyzer failed for all ${outcomes.length} entrypoints. First error: ${firstFailure.error}`);
    }

    const report: AnalyzerReport = { analyses: [], failed: [] };
    for (const outcome of outcomes) {
      if (outcome.succeeded) report.analyses.push(outcome.result);
      else report.failed.push({ entrypoint: outcome.item.entrypoint, reason: `The analyzer agent failed: ${outcome.error}` });
    }
    return report;
  }

  /** Gives every finding an id like "EP-003/F2" and a severity inside 1-10. */
  private toAnalysis(entrypoint: Entrypoint, answer: AnalyzerAnswer): EntrypointAnalysis {
    return {
      entrypointId: entrypoint.id,
      findings: answer.findings.map((finding, index) => ({
        id: `${entrypoint.id}/F${index + 1}`,
        entrypointId: entrypoint.id,
        finding: { ...finding, severity: normalizeSeverity(finding.severity) },
      })),
    };
  }

  summarize({ analyses, failed }: AnalyzerReport): string {
    const findings = analyses.reduce((sum, analysis) => sum + analysis.findings.length, 0);
    return `${findings} possible findings in ${analyses.length} entrypoints, ${failed.length} entrypoints failed`;
  }
}
