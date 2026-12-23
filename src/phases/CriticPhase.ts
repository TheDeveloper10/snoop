import type { CriticAgent, CriticAnswer } from "../agents/CriticAgent";
import { normalizeSeverity, type CandidateFinding, type RejectedFinding } from "../domain/Finding";
import { Phase } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";
import { settleAll } from "../pipeline/settleAll";
import type { AnalyzerReport, EntrypointAnalysis } from "./AnalyzerPhase";
import { ContextCollectionPhase } from "./ContextCollectionPhase";

export interface CriticReport {
  /** Findings the critic found meaningful, with the critic's corrections applied. */
  accepted: CandidateFinding[];
  rejected: RejectedFinding[];
  /** Entrypoints for which the critic agent failed. Their findings are passed on unreviewed. */
  unreviewedEntrypointIds: string[];
}

/** Phase 5: a critic agent per entrypoint decides which analyzer findings are meaningful. */
export class CriticPhase extends Phase<AnalyzerReport, CriticReport> {
  readonly name = "Critic";

  constructor(private readonly critic: CriticAgent) {
    super();
  }

  async run({ analyses }: AnalyzerReport, run: RunContext): Promise<CriticReport> {
    const contexts = run.outputs.of(ContextCollectionPhase);
    const toReview = analyses.filter((analysis) => analysis.findings.length > 0);
    const work = run.trackWork("entrypoints", toReview.length);

    const outcomes = await settleAll(toReview, work, (analysis) => {
      const context = contexts.contextOf(analysis.entrypointId);
      if (!context) throw new Error(`No context was collected for ${analysis.entrypointId}.`);
      return this.critic.run({ context, findings: analysis.findings }, analysis.entrypointId, run);
    });

    const report: CriticReport = { accepted: [], rejected: [], unreviewedEntrypointIds: [] };
    for (const outcome of outcomes) {
      if (outcome.succeeded) {
        this.applyReviews(outcome.item, outcome.result, report);
      } else {
        // Losing real findings is worse than passing weak ones on: the verifier still checks each of them.
        report.accepted.push(...outcome.item.findings);
        report.unreviewedEntrypointIds.push(outcome.item.entrypointId);
        run.step(`Critic failed for ${outcome.item.entrypointId}; its findings go on unreviewed.`);
      }
    }
    return report;
  }

  private applyReviews(analysis: EntrypointAnalysis, answer: CriticAnswer, report: CriticReport): void {
    for (const candidate of analysis.findings) {
      const review = answer.reviews.find((candidateReview) => candidateReview.findingId === candidate.id);
      if (!review) {
        report.accepted.push(candidate); // the critic skipped it: keep it for the verifier
      } else if (review.verdict === "reject") {
        report.rejected.push({ id: candidate.id, finding: candidate.finding, reason: review.reason });
      } else {
        const corrected = { ...candidate.finding, severity: normalizeSeverity(review.severity), exploitation: review.exploitation };
        report.accepted.push({ ...candidate, finding: corrected });
      }
    }
  }

  summarize({ accepted, rejected, unreviewedEntrypointIds }: CriticReport): string {
    const unreviewed = unreviewedEntrypointIds.length ? `, ${unreviewedEntrypointIds.length} entrypoints unreviewed` : "";
    return `${accepted.length} findings kept, ${rejected.length} rejected${unreviewed}`;
  }
}
