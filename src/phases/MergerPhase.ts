import type { CandidateFinding, Finding, FindingLocation, MergedFinding } from "../domain/Finding";
import type { FindingIdentifier } from "../domain/FindingIdentifier";
import type { FindingTextSimilarity } from "../domain/FindingTextSimilarity";
import { joinAllAlike } from "../domain/joinAllAlike";
import { Phase } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";
import type { CriticReport } from "./CriticPhase";
import { LanguageDetectionPhase } from "./LanguageDetectionPhase";

export interface MergedFindings {
  /** One finding per flaw, most severe first. */
  findings: MergedFinding[];
  /** How many findings were removed as duplicates. */
  duplicatesRemoved: number;
}

/**
 * Two reports at the same lines are the same flaw when their texts are at least this alike.
 * Measured on 54 pairs of a real run: reports of two different flaws at the same lines stayed
 * under 0.37, reports of one flaw were above 0.5.
 */
const SAME_FLAW_SIMILARITY = 0.45;

/** All reports with one identifier, the best one first. */
interface IdentityGroup {
  identity: string;
  candidates: CandidateFinding[];
}

/**
 * Phase 6: the same flaw is usually found from several entrypoints, and not always under the same name.
 * Reports are folded into one finding in two steps:
 *
 * 1. Every report gets a line-independent identifier; reports with the same identifier are one flaw.
 * 2. Two identifiers are one flaw when their reports point at the same lines of the same file and
 *    describe them with the same words (see `FindingTextSimilarity`). This catches the flaw one
 *    agent filed as "missing-authentication" and another as "missing-authorization".
 *
 * Reports at the same lines with different texts stay apart: one function can hold a missing
 * permission check and a broken query. Step 2 removes findings, so it is careful:
 *
 * - Two identifiers that one analysis reported side by side are never joined. An analyzer lists
 *   each flaw once, so it saw two flaws: an SQL injection and an XSS through the same parameter.
 * - Every identifier of a merged finding must match every other one. A and C are not joined
 *   through B when A and C alone do not match.
 *
 * No model is involved: this phase is fully deterministic.
 */
export class MergerPhase extends Phase<CriticReport, MergedFindings> {
  readonly name = "Merger";

  constructor(
    private readonly identifier: FindingIdentifier,
    private readonly similarity: FindingTextSimilarity,
  ) {
    super();
  }

  async run({ accepted }: CriticReport, run: RunContext): Promise<MergedFindings> {
    const codebase = run.outputs.of(LanguageDetectionPhase);

    const byIdentity = new Map<string, CandidateFinding[]>();
    for (const candidate of accepted) {
      const identity = this.identifier.identify(candidate.finding, codebase);
      byIdentity.set(identity, [...(byIdentity.get(identity) ?? []), candidate]);
    }
    // Sorted, so the result does not depend on the order in which the analyses arrived.
    const groups = [...byIdentity]
      .map(([identity, candidates]): IdentityGroup => ({ identity, candidates: this.bestFirst(candidates) }))
      .sort((left, right) => left.identity.localeCompare(right.identity));

    const flaws = joinAllAlike(groups, (first, second) => this.isSameFlaw(first, second));

    const findings = flaws.map((flaw): MergedFinding => {
      // The most severe report survives and gives the finding its identifier.
      const candidates = this.bestFirst(flaw.flatMap((group) => group.candidates));
      const survivor = candidates[0];
      return {
        identity: flaw.find((group) => group.candidates.includes(survivor))!.identity,
        finding: survivor.finding,
        entrypointIds: [...new Set(candidates.map((candidate) => candidate.entrypointId))],
        candidateIds: candidates.map((candidate) => candidate.id),
      };
    });

    findings.sort((left, right) => right.finding.severity - left.finding.severity || left.identity.localeCompare(right.identity));
    return { findings, duplicatesRemoved: accepted.length - findings.length };
  }

  /** The most severe report first; on a tie, the one with the most evidence. */
  private bestFirst(candidates: CandidateFinding[]): CandidateFinding[] {
    return [...candidates].sort(
      (left, right) =>
        right.finding.severity - left.finding.severity || right.finding.evidence.length - left.finding.evidence.length,
    );
  }

  /** Each identifier is compared by its best report. */
  private isSameFlaw(first: IdentityGroup, second: IdentityGroup): boolean {
    const [firstReport, secondReport]: Finding[] = [first.candidates[0].finding, second.candidates[0].finding];
    return (
      !this.wereReportedTogether(first, second) &&
      firstReport.location.file === secondReport.location.file &&
      this.haveSharedLines(firstReport.location, secondReport.location) &&
      this.similarity.between(firstReport, secondReport) >= SAME_FLAW_SIMILARITY
    );
  }

  /** True when the analysis of one entrypoint reported both identifiers. */
  private wereReportedTogether(first: IdentityGroup, second: IdentityGroup): boolean {
    const entrypointIds = new Set(first.candidates.map((candidate) => candidate.entrypointId));
    return second.candidates.some((candidate) => entrypointIds.has(candidate.entrypointId));
  }

  /** False when the lines of one of the reports are unknown. */
  private haveSharedLines(first: FindingLocation, second: FindingLocation): boolean {
    const firstLines = this.lineRange(first);
    const secondLines = this.lineRange(second);
    if (!firstLines || !secondLines) return false;
    return firstLines.start <= secondLines.end && secondLines.start <= firstLines.end;
  }

  private lineRange({ startLine, endLine }: FindingLocation): { start: number; end: number } | null {
    if (startLine === null) return null;
    const otherLine = endLine ?? startLine;
    return { start: Math.min(startLine, otherLine), end: Math.max(startLine, otherLine) };
  }

  summarize({ findings, duplicatesRemoved }: MergedFindings): string {
    return `${findings.length} unique findings, ${duplicatesRemoved} duplicates removed`;
  }
}
