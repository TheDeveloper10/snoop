import type { AgentSettings } from "../agents/AgentSettings";
import type { AnalysisTarget, LanguageShare } from "../domain/Codebase";
import type { Entrypoint } from "../domain/Entrypoint";
import type { VerifiedFinding } from "../domain/Finding";
import type { NotAnalyzedEntrypoint } from "../phases/ContextCollectionPhase";
import type { RunUsage } from "../storage/RunUsageRepository";
import type { CodeExcerpt } from "./CodeExcerpt";

/** How many findings were left after each phase. */
export interface ReportStatistics {
  sourceFiles: number;
  entrypoints: number;
  analyzedEntrypoints: number;
  analyzerFindings: number;
  acceptedByCritic: number;
  uniqueFindings: number;
  reportedFindings: number;
}

/** A finding as the report shows it: together with the code it points at. */
export interface ReportedFinding extends VerifiedFinding {
  /** null when the place is unknown or its file was not loaded. */
  code: CodeExcerpt | null;
}

/** One entry of the report: a problem, and the other places where the same problem was found. */
export interface ReportedProblem {
  /** The most severe finding of the entry. */
  finding: ReportedFinding;
  /** The same problem at other places, most severe first. Empty for most problems. */
  otherPlaces: ReportedFinding[];
}

/** Everything the report shows. */
export interface ReportData {
  runId: string;
  generatedAt: Date;
  targets: AnalysisTarget[];
  languages: LanguageShare[];
  entrypoints: Entrypoint[];
  /** Most severe first. */
  findings: ReportedFinding[];
  /** The same findings as the report lists them: a problem found at several places is one entry. */
  problems: ReportedProblem[];
  notAnalyzed: NotAnalyzedEntrypoint[];
  statistics: ReportStatistics;
  /** Agent name -> models and effort used. */
  agents: Record<string, AgentSettings>;
  /** Time and model usage of the phases before the report. */
  usage: RunUsage;
}
