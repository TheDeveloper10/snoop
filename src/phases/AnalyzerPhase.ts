import type { AnalyzerAgent } from "../agents/AnalyzerAgent";
import { normalizeSeverity, type CandidateFinding } from "../domain/Finding";
import { Phase } from "../pipeline/Phase";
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

/** Phase 4: one analyzer agent per entrypoint looks for bugs and vulnerabilities. */
export class AnalyzerPhase extends Phase<CollectedContexts, AnalyzerReport> {
  readonly name = "Analyzer";

  constructor(private readonly analyzer: AnalyzerAgent) {
    super();
  }

  async run({ contexts }: CollectedContexts, run: RunContext): Promise<AnalyzerReport> {
    const work = run.trackWork("entrypoints", contexts.length);
    const outcomes = await settleAll(contexts, work, (context) => this.analyzer.run(context, context.entrypoint.id, run));

    // When no entrypoint could be analyzed, something basic is wrong (key, model name, credits).
    // An empty report would look like "no problems found", so the run stops instead.
    const firstFailure = outcomes.find((outcome) => !outcome.succeeded);
    if (firstFailure && !firstFailure.succeeded && outcomes.every((outcome) => !outcome.succeeded)) {
      throw new Error(`The analyzer failed for all ${outcomes.length} entrypoints. First error: ${firstFailure.error}`);
    }

    const report: AnalyzerReport = { analyses: [], failed: [] };
    for (const outcome of outcomes) {
      const entrypoint = outcome.item.entrypoint;
      if (!outcome.succeeded) {
        report.failed.push({ entrypoint, reason: `The analyzer agent failed: ${outcome.error}` });
        continue;
      }
      report.analyses.push({
        entrypointId: entrypoint.id,
        findings: outcome.result.findings.map((finding, index) => ({
          id: `${entrypoint.id}/F${index + 1}`,
          entrypointId: entrypoint.id,
          finding: { ...finding, severity: normalizeSeverity(finding.severity) },
        })),
      });
    }
    return report;
  }

  summarize({ analyses, failed }: AnalyzerReport): string {
    const findings = analyses.reduce((sum, analysis) => sum + analysis.findings.length, 0);
    return `${findings} possible findings in ${analyses.length} entrypoints, ${failed.length} entrypoints failed`;
  }
}
