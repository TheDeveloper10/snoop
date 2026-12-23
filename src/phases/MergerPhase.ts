import type { CandidateFinding, MergedFinding } from "../domain/Finding";
import type { FindingIdentifier } from "../domain/FindingIdentifier";
import { Phase } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";
import type { CriticReport } from "./CriticPhase";
import { LanguageDetectionPhase } from "./LanguageDetectionPhase";

export interface MergedFindings {
  /** One finding per identifier, most severe first. */
  findings: MergedFinding[];
  /** How many findings were removed as duplicates. */
  duplicatesRemoved: number;
}

/**
 * Phase 6: the same flaw is usually found from several entrypoints. Every finding gets a
 * line-independent identifier, and of all findings with the same identifier only one survives.
 * No model is involved: this phase is fully deterministic.
 */
export class MergerPhase extends Phase<CriticReport, MergedFindings> {
  readonly name = "Merger";

  constructor(private readonly identifier: FindingIdentifier) {
    super();
  }

  async run({ accepted }: CriticReport, run: RunContext): Promise<MergedFindings> {
    const codebase = run.outputs.of(LanguageDetectionPhase);

    const groups = new Map<string, CandidateFinding[]>();
    for (const candidate of accepted) {
      const identity = this.identifier.identify(candidate.finding, codebase);
      groups.set(identity, [...(groups.get(identity) ?? []), candidate]);
    }

    const findings = [...groups].map(([identity, duplicates]): MergedFinding => {
      // The most severe report survives; on a tie, the one with the most evidence.
      const [survivor, ...others] = [...duplicates].sort(
        (left, right) =>
          right.finding.severity - left.finding.severity || right.finding.evidence.length - left.finding.evidence.length,
      );
      const ordered = [survivor, ...others];
      return {
        identity,
        finding: survivor.finding,
        entrypointIds: [...new Set(ordered.map((candidate) => candidate.entrypointId))],
        candidateIds: ordered.map((candidate) => candidate.id),
      };
    });

    findings.sort((left, right) => right.finding.severity - left.finding.severity || left.identity.localeCompare(right.identity));
    return { findings, duplicatesRemoved: accepted.length - findings.length };
  }

  summarize({ findings, duplicatesRemoved }: MergedFindings): string {
    return `${findings.length} unique findings, ${duplicatesRemoved} duplicates removed`;
  }
}
