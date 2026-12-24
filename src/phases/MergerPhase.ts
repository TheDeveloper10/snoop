import type { CandidateFinding, Finding, FindingLocation, MergedFinding } from "../domain/Finding";
import { areRelatedGroups } from "../domain/FindingGroup";
import type { FindingIdentifier } from "../domain/FindingIdentifier";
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
 * Two reports with related groups are the same flaw only when they share at least this part of
 * their lines. Less than that is usually a second problem in the same function.
 */
const MIN_SHARED_LINES = 0.5;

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
 *    their groups are equal or related (see `areRelatedGroups`). This catches the flaw one agent
 *    filed as "missing-authentication" and another as "missing-authorization".
 *
 * Reports at the same lines with unrelated groups stay apart: one function can hold a missing
 * permission check and a broken query.
 *
 * No model is involved: this phase is fully deterministic.
 */
export class MergerPhase extends Phase<CriticReport, MergedFindings> {
  readonly name = "Merger";

  constructor(private readonly identifier: FindingIdentifier) {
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

    const findings = this.joinSameFlaws(groups).map((flaw): MergedFinding => {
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

  /** Puts identifiers that describe the same flaw together. Each identifier is compared by its best report. */
  private joinSameFlaws(groups: IdentityGroup[]): IdentityGroup[][] {
    // flawOf[i] is the index of the flaw that group i belongs to.
    const flawOf = groups.map((_, index) => index);
    for (let later = 1; later < groups.length; later++) {
      for (let earlier = 0; earlier < later; earlier++) {
        if (flawOf[earlier] === flawOf[later]) continue;
        if (!this.isSameFlaw(groups[earlier].candidates[0].finding, groups[later].candidates[0].finding)) continue;
        const absorbed = flawOf[later];
        for (let index = 0; index < flawOf.length; index++) if (flawOf[index] === absorbed) flawOf[index] = flawOf[earlier];
      }
    }

    const flaws = new Map<number, IdentityGroup[]>();
    groups.forEach((group, index) => flaws.set(flawOf[index], [...(flaws.get(flawOf[index]) ?? []), group]));
    return [...flaws.values()];
  }

  private isSameFlaw(first: Finding, second: Finding): boolean {
    if (first.location.file !== second.location.file) return false;
    const shared = this.sharedLines(first.location, second.location);
    if (shared === 0) return false;
    if (first.group === second.group) return true;
    return areRelatedGroups(first.group, second.group) && shared >= MIN_SHARED_LINES;
  }

  /** Which part of the lines of two reports is the same: 0 (nothing, or lines unknown) to 1 (exactly the same lines). */
  private sharedLines(first: FindingLocation, second: FindingLocation): number {
    const firstLines = this.lineRange(first);
    const secondLines = this.lineRange(second);
    if (!firstLines || !secondLines) return 0;

    const shared = Math.min(firstLines.end, secondLines.end) - Math.max(firstLines.start, secondLines.start) + 1;
    if (shared <= 0) return 0;
    const covered = Math.max(firstLines.end, secondLines.end) - Math.min(firstLines.start, secondLines.start) + 1;
    return shared / covered;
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
