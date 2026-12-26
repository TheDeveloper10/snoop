import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentSettings } from "../agents/AgentSettings";
import { Phase } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";
import type { HtmlReportRenderer } from "../report/HtmlReportRenderer";
import { excerptOf } from "../report/CodeExcerpt";
import type { ReportData } from "../report/ReportData";
import type { SimilarFindingGrouper } from "../report/SimilarFindingGrouper";
import type { RunUsageRepository } from "../storage/RunUsageRepository";
import { AnalyzerPhase } from "./AnalyzerPhase";
import { ContextCollectionPhase } from "./ContextCollectionPhase";
import { CriticPhase } from "./CriticPhase";
import { EntrypointDiscoveryPhase } from "./EntrypointDiscoveryPhase";
import { LanguageDetectionPhase } from "./LanguageDetectionPhase";
import { MergerPhase } from "./MergerPhase";
import type { VerificationReport } from "./VerifierPhase";

export interface ReportSummary {
  reportPath: string;
  findings: number;
  highestSeverity: number | null;
  notAnalyzedEntrypoints: number;
}

/**
 * Phase 8: writes the HTML report with every verified finding, the most severe first.
 * A problem that was found at several places is shown as one entry with all its places.
 */
export class ReportPhase extends Phase<VerificationReport, ReportSummary> {
  readonly name = "Report";

  constructor(
    private readonly renderer: HtmlReportRenderer,
    private readonly grouper: SimilarFindingGrouper,
    private readonly reportPath: string,
    /** Shown in the report so a reader knows which models produced it. */
    private readonly agents: Record<string, AgentSettings>,
    /** Where the time and the cost of the run are read from. */
    private readonly usage: RunUsageRepository,
  ) {
    super();
  }

  async run(verification: VerificationReport, run: RunContext): Promise<ReportSummary> {
    const data = this.gatherData(verification, run);
    mkdirSync(dirname(this.reportPath), { recursive: true });
    writeFileSync(this.reportPath, this.renderer.render(data), "utf8");

    return {
      reportPath: this.reportPath,
      findings: data.findings.length,
      highestSeverity: data.findings[0]?.finding.severity ?? null,
      notAnalyzedEntrypoints: data.notAnalyzed.length,
    };
  }

  private gatherData({ reportable }: VerificationReport, run: RunContext): ReportData {
    const codebase = run.outputs.of(LanguageDetectionPhase);
    const catalog = run.outputs.of(EntrypointDiscoveryPhase);
    const contexts = run.outputs.of(ContextCollectionPhase);
    const analysis = run.outputs.of(AnalyzerPhase);
    const critique = run.outputs.of(CriticPhase);
    const merged = run.outputs.of(MergerPhase);
    const findings = reportable.map((finding) => ({ ...finding, code: excerptOf(finding.finding.location, codebase) }));

    return {
      runId: run.runId,
      generatedAt: new Date(),
      targets: codebase.targets,
      languages: codebase.languages,
      entrypoints: catalog.entrypoints,
      findings,
      problems: this.grouper.group(findings),
      notAnalyzed: [...contexts.skipped, ...analysis.failed],
      statistics: {
        sourceFiles: codebase.codeFiles.length,
        entrypoints: catalog.entrypoints.length,
        analyzedEntrypoints: analysis.analyses.length,
        analyzerFindings: analysis.analyses.reduce((sum, { findings }) => sum + findings.length, 0),
        acceptedByCritic: critique.accepted.length,
        uniqueFindings: merged.findings.length,
        reportedFindings: reportable.length,
      },
      agents: this.agents,
      usage: this.usage.usageOf(run.runId),
    };
  }

  summarize({ reportPath, findings, notAnalyzedEntrypoints }: ReportSummary): string {
    const skipped = notAnalyzedEntrypoints ? `, ${notAnalyzedEntrypoints} entrypoints not analyzed` : "";
    return `${findings} findings${skipped} -> ${reportPath}`;
  }
}
