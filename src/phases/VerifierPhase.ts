import type { VerifierAgent, VerifierAnswer, VerifierInput } from "../agents/VerifierAgent";
import type { Entrypoint } from "../domain/Entrypoint";
import type { ContextFile } from "../domain/EntrypointContext";
import { normalizeSeverity, type MergedFinding, type RejectedFinding, type VerifiedFinding } from "../domain/Finding";
import { Phase } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";
import { settleAll } from "../pipeline/settleAll";
import { ContextCollectionPhase } from "./ContextCollectionPhase";
import { EntrypointDiscoveryPhase } from "./EntrypointDiscoveryPhase";
import { LanguageDetectionPhase } from "./LanguageDetectionPhase";
import type { MergedFindings } from "./MergerPhase";

export interface VerificationReport {
  /** The findings that go into the report, most severe first. */
  reportable: VerifiedFinding[];
  rejected: RejectedFinding[];
}

/** Phase 7: a verifier agent per merged finding takes the final decision: report it or not. */
export class VerifierPhase extends Phase<MergedFindings, VerificationReport> {
  readonly name = "Verifier";

  constructor(private readonly verifier: VerifierAgent) {
    super();
  }

  async run({ findings }: MergedFindings, run: RunContext): Promise<VerificationReport> {
    const work = run.trackWork("findings", findings.length);
    const outcomes = await settleAll(findings, work, (finding) =>
      this.verifier.run(this.inputFor(finding, run), finding.identity, run),
    );

    const report: VerificationReport = { reportable: [], rejected: [] };
    for (const outcome of outcomes) {
      const merged = outcome.item;
      if (!outcome.succeeded) {
        // An unverified finding is reported with a warning instead of silently dropped.
        report.reportable.push({
          identity: merged.identity,
          finding: merged.finding,
          entrypointIds: merged.entrypointIds,
          status: "unverified",
          confidence: null,
          verifierNote: `The verifier agent failed: ${outcome.error}`,
        });
      } else if (outcome.result.verdict === "rejected") {
        report.rejected.push({ id: merged.identity, finding: merged.finding, reason: outcome.result.reason });
      } else {
        report.reportable.push(this.confirm(merged, outcome.result));
      }
    }
    report.reportable.sort((left, right) => right.finding.severity - left.finding.severity || left.identity.localeCompare(right.identity));
    return report;
  }

  /**
   * The verifier reads the code of one entrypoint the finding was reported from, plus the file the finding points at.
   * A database layer is a class without its callers, so another entrypoint is taken when there is one:
   * only there the verifier can see if a caller already does the check that seems to be missing.
   */
  private inputFor(finding: MergedFinding, run: RunContext): VerifierInput {
    const catalog = run.outputs.of(EntrypointDiscoveryPhase);
    const contexts = run.outputs.of(ContextCollectionPhase);
    const codebase = run.outputs.of(LanguageDetectionPhase);

    const entrypoints = finding.entrypointIds
      .map((id) => catalog.byId(id))
      .filter((entrypoint): entrypoint is Entrypoint => entrypoint !== undefined);
    const analyzed = entrypoints.filter((entrypoint) => contexts.contextOf(entrypoint.id) !== undefined);
    const withCallers = analyzed.find((entrypoint) => entrypoint.kind !== "database") ?? analyzed[0];
    const files: ContextFile[] = [...(withCallers ? contexts.contextOf(withCallers.id)!.files : [])];

    const locatedFile = codebase.fileAt(finding.finding.location.file);
    if (locatedFile && !files.some(({ file }) => file === locatedFile)) {
      files.push({ file: locatedFile, depth: 1, reason: "the finding points at this file", addedBy: "rules" });
    }
    return { finding, entrypoints, files };
  }

  private confirm(merged: MergedFinding, answer: VerifierAnswer): VerifiedFinding {
    return {
      identity: merged.identity,
      finding: {
        ...merged.finding,
        title: answer.title,
        severity: normalizeSeverity(answer.severity),
        description: answer.description,
        exploitation: answer.exploitation,
        recommendation: answer.recommendation,
      },
      entrypointIds: merged.entrypointIds,
      status: "confirmed",
      confidence: answer.confidence,
      verifierNote: answer.reason,
    };
  }

  summarize({ reportable, rejected }: VerificationReport): string {
    const unverified = reportable.filter((finding) => finding.status === "unverified").length;
    return `${reportable.length - unverified} confirmed, ${rejected.length} rejected${unverified ? `, ${unverified} could not be verified` : ""}`;
  }
}
