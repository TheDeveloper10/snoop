import type { VerifiedFinding } from "../domain/Finding";
import type { FindingTextSimilarity } from "../domain/FindingTextSimilarity";
import { joinConnected } from "../domain/joinConnected";
import type { ReportedProblem } from "./ReportData";

/**
 * Two findings of the same group are one problem at two places when their texts are at least this alike.
 * Measured on the reports of two real runs: above this value the pairs were one mistake made at
 * several places (seven seeding scripts without a login check, one weak token generator used twice).
 */
const SAME_PROBLEM_SIMILARITY = 0.55;

/**
 * Puts findings that describe the same problem at different places into one entry of the report.
 *
 * Nothing is removed. Every place was checked by the verifier on its own and keeps its own text;
 * the reader sees the mistake once, with the list of places to fix.
 *
 * No model is involved: the same findings always give the same entries.
 */
export class SimilarFindingGrouper {
  constructor(private readonly similarity: FindingTextSimilarity) {}

  /** @param findings most severe first. The entries, and the places inside an entry, keep that order. */
  group(findings: VerifiedFinding[]): ReportedProblem[] {
    return joinConnected(findings, (first, second) => this.isSameProblem(first, second)).map(
      ([finding, ...otherPlaces]): ReportedProblem => ({ finding, otherPlaces }),
    );
  }

  private isSameProblem({ finding: first }: VerifiedFinding, { finding: second }: VerifiedFinding): boolean {
    return first.group === second.group && this.similarity.between(first, second) >= SAME_PROBLEM_SIMILARITY;
  }
}
