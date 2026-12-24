import type { AgentSettings } from "../agents/AgentSettings";
import type { AnalysisTarget, LanguageShare } from "../domain/Codebase";
import type { Entrypoint } from "../domain/Entrypoint";
import type { VerifiedFinding } from "../domain/Finding";
import type { NotAnalyzedEntrypoint } from "../phases/ContextCollectionPhase";

/** How many findings were left after each phase. */
export interface ReportStatistics {
  sourceFiles: number;
  entrypoints: number;
  analyzedEntrypoints: number;
  /** Database layers that were analyzed as part of other entrypoints, not on their own. */
  coveredEntrypoints: number;
  analyzerFindings: number;
  acceptedByCritic: number;
  uniqueFindings: number;
  reportedFindings: number;
}

/** One entry of the report: a problem, and the other places where the same problem was found. */
export interface ReportedProblem {
  /** The most severe finding of the entry. */
  finding: VerifiedFinding;
  /** The same problem at other places, most severe first. Empty for most problems. */
  otherPlaces: VerifiedFinding[];
}

/** Everything the report shows. */
export interface ReportData {
  runId: string;
  generatedAt: Date;
  targets: AnalysisTarget[];
  languages: LanguageShare[];
  entrypoints: Entrypoint[];
  /** Most severe first. */
  findings: VerifiedFinding[];
  /** The same findings as the report lists them: a problem found at several places is one entry. */
  problems: ReportedProblem[];
  notAnalyzed: NotAnalyzedEntrypoint[];
  statistics: ReportStatistics;
  /** Agent name -> models and effort used. */
  agents: Record<string, AgentSettings>;
}
