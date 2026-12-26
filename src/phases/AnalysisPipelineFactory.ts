import { AnalyzerAgent } from "../agents/AnalyzerAgent";
import { ContextScoutAgent } from "../agents/ContextScoutAgent";
import { CriticAgent } from "../agents/CriticAgent";
import { EntrypointScoutAgent } from "../agents/EntrypointScoutAgent";
import { VerifierAgent } from "../agents/VerifierAgent";
import type { AppConfig } from "../config/AppConfig";
import type { ContextCollector } from "../context/ContextCollector";
import { EntryFileContextCollector } from "../context/EntryFileContextCollector";
import { ImportGraphContextCollector } from "../context/ImportGraphContextCollector";
import { ScoutAssistedContextCollector } from "../context/ScoutAssistedContextCollector";
import type { EntrypointDetector } from "../discovery/EntrypointDetector";
import { EntrypointDetectorChain } from "../discovery/EntrypointDetectorChain";
import { LlmEntrypointDetector } from "../discovery/LlmEntrypointDetector";
import { RuleBasedEntrypointDetector } from "../discovery/RuleBasedEntrypointDetector";
import { FindingFileResolver } from "../domain/FindingFileResolver";
import { FindingIdentifier } from "../domain/FindingIdentifier";
import { FindingTextSimilarity } from "../domain/FindingTextSimilarity";
import { LanguageRegistry } from "../languages/LanguageRegistry";
import type { LlmClient } from "../llm/LlmClient";
import { Pipeline } from "../pipeline/Pipeline";
import { HtmlReportRenderer } from "../report/HtmlReportRenderer";
import { SimilarFindingGrouper } from "../report/SimilarFindingGrouper";
import type { RunUsageRepository } from "../storage/RunUsageRepository";
import { CodebaseLoader } from "../workspace/CodebaseLoader";
import { AnalyzerPhase } from "./AnalyzerPhase";
import { ContextCollectionPhase } from "./ContextCollectionPhase";
import { CriticPhase } from "./CriticPhase";
import { EntrypointDiscoveryPhase } from "./EntrypointDiscoveryPhase";
import { LanguageDetectionPhase, type AnalysisRequest } from "./LanguageDetectionPhase";
import { MergerPhase } from "./MergerPhase";
import { ReportPhase, type ReportSummary } from "./ReportPhase";
import { VerifierPhase } from "./VerifierPhase";

/**
 * How entrypoints and context are found:
 * - "rules":  only the deterministic language rules (no scout agent; free and repeatable),
 * - "llm":    only the scout agent,
 * - "hybrid": the rules first, then the scout agent adds what they missed.
 */
export const STRATEGIES = ["hybrid", "rules", "llm"] as const;
export type Strategy = (typeof STRATEGIES)[number];

/** How often the context scout may look at one context again after files were added. */
const CONTEXT_SCOUT_ROUNDS = 2;

/**
 * The one place that decides which phases run and in which order.
 * A new phase (for example an exploit phase between Verifier and Report) is added here.
 */
export class AnalysisPipelineFactory {
  private readonly languages = LanguageRegistry.withBuiltInLanguages();

  constructor(
    private readonly config: AppConfig,
    private readonly llm: LlmClient,
    private readonly usage: RunUsageRepository,
  ) {}

  create(strategy: Strategy, reportPath: string): Pipeline<AnalysisRequest, ReportSummary> {
    const { agents, maxContextTokens } = this.config;
    const similarity = new FindingTextSimilarity();

    return Pipeline.startingWith(new LanguageDetectionPhase(new CodebaseLoader(this.languages.supportedLanguages)))
      .then(new EntrypointDiscoveryPhase(this.createEntrypointDetector(strategy)))
      .then(new ContextCollectionPhase(this.createContextCollector(strategy), maxContextTokens))
      .then(new AnalyzerPhase(new AnalyzerAgent(agents.analyzer, this.llm), new FindingFileResolver()))
      // The critic reviews every analysis as soon as it is ready, while the analyzer still works on the others.
      .thenWithoutWaiting(new CriticPhase(new CriticAgent(agents.critic, this.llm)))
      .then(new MergerPhase(new FindingIdentifier(this.languages), similarity))
      .then(new VerifierPhase(new VerifierAgent(agents.verifier, this.llm)))
      .then(new ReportPhase(new HtmlReportRenderer(), new SimilarFindingGrouper(similarity), reportPath, agents, this.usage));
  }

  private createEntrypointDetector(strategy: Strategy): EntrypointDetector {
    const rules = new RuleBasedEntrypointDetector(this.languages);
    const scout = new LlmEntrypointDetector(new EntrypointScoutAgent(this.config.agents.scout, this.llm), this.config.scoutBatchTokens);

    if (strategy === "rules") return rules;
    if (strategy === "llm") return scout;
    return new EntrypointDetectorChain([rules, scout]);
  }

  private createContextCollector(strategy: Strategy): ContextCollector {
    const { maxContextDepth, maxContextTokens } = this.config;
    const importGraph = new ImportGraphContextCollector(this.languages, maxContextDepth, maxContextTokens);
    if (strategy === "rules") return importGraph;

    const firstCollector = strategy === "llm" ? new EntryFileContextCollector() : importGraph;
    const scout = new ContextScoutAgent(this.config.agents.scout, this.llm);
    return new ScoutAssistedContextCollector(firstCollector, scout, CONTEXT_SCOUT_ROUNDS, maxContextTokens);
  }
}
