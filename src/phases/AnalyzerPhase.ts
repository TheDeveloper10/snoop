import type { AnalyzerAgent, AnalyzerAnswer } from "../agents/AnalyzerAgent";
import type { Codebase } from "../domain/Codebase";
import type { EntrypointContext } from "../domain/EntrypointContext";
import { normalizeSeverity, type CandidateFinding, type RejectedFinding } from "../domain/Finding";
import type { FindingFileResolver } from "../domain/FindingFileResolver";
import { StreamingPhase } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";
import { settleAll } from "../pipeline/settleAll";
import type { CollectedContexts, NotAnalyzedEntrypoint } from "./ContextCollectionPhase";
import { LanguageDetectionPhase } from "./LanguageDetectionPhase";

/** What the analyzer reported for one entrypoint. */
export interface EntrypointAnalysis {
  entrypointId: string;
  findings: CandidateFinding[];
  /** Findings that point at a file that is not part of the analyzed code. They go no further. */
  dropped: RejectedFinding[];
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

  constructor(
    private readonly analyzer: AnalyzerAgent,
    private readonly fileResolver: FindingFileResolver,
  ) {
    super();
  }

  async runAndHandOver(
    { contexts }: CollectedContexts,
    run: RunContext,
    handOver: (analysis: EntrypointAnalysis) => void,
  ): Promise<AnalyzerReport> {
    const codebase = run.outputs.of(LanguageDetectionPhase);
    const work = run.trackWork("entrypoints", contexts.length);
    const outcomes = await settleAll(contexts, work, async (context) => {
      const answer = await this.analyzer.run(context, context.entrypoint.id, run);
      const analysis = this.toAnalysis(context, answer, codebase, run);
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

  /**
   * Gives every finding an id like "EP-003/F2" and a severity inside 1-10, and makes sure it points
   * at a real file: a path the model wrote slightly wrong is corrected, an invented one drops the finding.
   */
  private toAnalysis(context: EntrypointContext, answer: AnalyzerAnswer, codebase: Codebase, run: RunContext): EntrypointAnalysis {
    const entrypointId = context.entrypoint.id;
    const filesRead = context.files.map(({ file }) => file);
    const analysis: EntrypointAnalysis = { entrypointId, findings: [], dropped: [] };

    answer.findings.forEach((reported, index) => {
      const id = `${entrypointId}/F${index + 1}`;
      const finding = { ...reported, severity: normalizeSeverity(reported.severity) };
      const file = this.fileResolver.resolve(reported.location.file, filesRead, codebase);
      if (!file) {
        const reason = `It points at "${reported.location.file}", which is not a file of the analyzed code.`;
        analysis.dropped.push({ id, finding, reason });
        run.step(`Dropped ${id} "${reported.title}": ${reason}`);
        return;
      }
      analysis.findings.push({ id, entrypointId, finding: { ...finding, location: { ...finding.location, file: file.path } } });
    });
    return analysis;
  }

  summarize({ analyses, failed }: AnalyzerReport): string {
    const count = (pick: (analysis: EntrypointAnalysis) => unknown[]) => analyses.reduce((sum, analysis) => sum + pick(analysis).length, 0);
    const dropped = count((analysis) => analysis.dropped);
    return (
      `${count((analysis) => analysis.findings)} possible findings in ${analyses.length} entrypoints, ${failed.length} entrypoints failed` +
      (dropped ? `, ${dropped} findings dropped (unknown file)` : "")
    );
  }
}
