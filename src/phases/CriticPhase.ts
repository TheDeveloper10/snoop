import type { CriticAgent, CriticAnswer } from "../agents/CriticAgent";
import { normalizeSeverity, type CandidateFinding, type RejectedFinding } from "../domain/Finding";
import { EarlyStartPhase, type EarlyWork } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";
import { settle, type Settled } from "../pipeline/settleAll";
import type { AnalyzerReport, EntrypointAnalysis } from "./AnalyzerPhase";
import { ContextCollectionPhase } from "./ContextCollectionPhase";

type Review = Settled<EntrypointAnalysis, CriticAnswer>;

export interface CriticReport {
  /** Findings the critic found meaningful, with the critic's corrections applied. */
  accepted: CandidateFinding[];
  rejected: RejectedFinding[];
  /** Entrypoints for which the critic agent failed. Their findings are passed on unreviewed. */
  unreviewedEntrypointIds: string[];
}

/**
 * Phase 5: a critic agent per entrypoint decides which analyzer findings are meaningful.
 * It does not need the whole analyzer report: it reviews each analysis as soon as it gets it.
 */
export class CriticPhase extends EarlyStartPhase<EntrypointAnalysis, AnalyzerReport, CriticReport> {
  readonly name = "Critic";

  constructor(private readonly critic: CriticAgent) {
    super();
  }

  startEarly(run: RunContext): EarlyWork<EntrypointAnalysis, AnalyzerReport, CriticReport> {
    const contexts = run.outputs.of(ContextCollectionPhase);
    const work = run.trackWork("entrypoints");
    const reviews = new Map<string, Promise<Review>>();

    return {
      accept: (analysis) => {
        if (analysis.findings.length === 0) return; // nothing to review
        work.expectOneMore();
        const review = settle(analysis, work, () => {
          const context = contexts.contextOf(analysis.entrypointId);
          if (!context) throw new Error(`No context was collected for ${analysis.entrypointId}.`);
          return this.critic.run({ context, findings: analysis.findings }, analysis.entrypointId, run);
        });
        reviews.set(analysis.entrypointId, review);
      },

      finish: async ({ analyses }) => {
        // In the order of the analyzer report, so the result does not depend on which review started first.
        const started = analyses.flatMap((analysis) => reviews.get(analysis.entrypointId) ?? []);
        return this.toReport(await Promise.all(started), run);
      },
    };
  }

  protected partsOf({ analyses }: AnalyzerReport): EntrypointAnalysis[] {
    return analyses;
  }

  private toReport(reviews: Review[], run: RunContext): CriticReport {
    const report: CriticReport = { accepted: [], rejected: [], unreviewedEntrypointIds: [] };
    for (const review of reviews) {
      if (review.succeeded) {
        this.applyReviews(review.item, review.result, report);
      } else {
        // Losing real findings is worse than passing weak ones on: the verifier still checks each of them.
        report.accepted.push(...review.item.findings);
        report.unreviewedEntrypointIds.push(review.item.entrypointId);
        run.step(`Critic failed for ${review.item.entrypointId}; its findings go on unreviewed.`);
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
