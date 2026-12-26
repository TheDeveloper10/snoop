import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { describeForStorage, type AppConfig } from "../config/AppConfig";
import { createLlmClient } from "../llm/createLlmClient";
import type { LlmClient } from "../llm/LlmClient";
import { RecordingLlmClient } from "../llm/RecordingLlmClient";
import { RetryingLlmClient } from "../llm/RetryingLlmClient";
import { AnalysisPipelineFactory, type Strategy } from "../phases/AnalysisPipelineFactory";
import type { ReportSummary } from "../phases/ReportPhase";
import { AgentPool } from "../pipeline/AgentPool";
import { RunContext } from "../pipeline/RunContext";
import { ConsoleProgressReporter } from "../progress/ConsoleProgressReporter";
import { EventRecorder } from "../progress/EventRecorder";
import type { RunEventListener } from "../progress/RunEvent";
import { RunEventBus } from "../progress/RunEventBus";
import { LlmCallRepository } from "../storage/LlmCallRepository";
import { RunRepository } from "../storage/RunRepository";
import { RunUsageRepository } from "../storage/RunUsageRepository";
import { SnoopDatabase } from "../storage/SnoopDatabase";

export interface AnalyseOptions {
  targets: string[];
  strategy: Strategy;
  /** Where the HTML report is written; null = a new file in ./snoop-reports. */
  reportPath: string | null;
}

/** Sortable and easy to read, e.g. "20261223-141502-a3f9". */
function createRunId(): string {
  const now = new Date().toISOString().replace(/[-:]/g, "");
  return `${now.slice(0, 8)}-${now.slice(9, 15)}-${randomBytes(2).toString("hex")}`;
}

/** `snoop analyse`: wires everything for one run, executes the pipeline and records the outcome. */
export class AnalyseCommand {
  constructor(
    private readonly config: AppConfig,
    /** Replaceable so tests can run the whole command against a fake model. */
    private readonly connectToModels: (config: AppConfig) => LlmClient = (config) => createLlmClient(config.llm),
    private readonly progress: RunEventListener = new ConsoleProgressReporter(),
  ) {}

  /** Returns the report summary, or throws when the run failed. */
  async execute(options: AnalyseOptions): Promise<ReportSummary> {
    const runId = createRunId();
    const database = new SnoopDatabase(this.config.sqlitePath);
    const runs = new RunRepository(database);
    const llmCalls = new LlmCallRepository(database);

    const events = new RunEventBus();
    events.subscribe(new EventRecorder(runId, runs));
    events.subscribe(this.progress);

    // Every model call is recorded; failed calls are retried (and each retry is recorded too).
    const llm = new RetryingLlmClient(new RecordingLlmClient(this.connectToModels(this.config), llmCalls));
    const reportPath = resolve(options.reportPath ?? `snoop-reports/snoop-report-${runId}.html`);
    const pipeline = new AnalysisPipelineFactory(this.config, llm, new RunUsageRepository(database)).create(options.strategy, reportPath);
    const run = new RunContext(runId, events, new AgentPool(this.config.maxConcurrentAgents, events));

    const startedAt = Date.now();
    runs.startRun(runId, options.targets, { strategy: options.strategy, ...describeForStorage(this.config) });
    events.publish({ type: "run-started", runId, targets: options.targets, databasePath: this.config.sqlitePath });

    try {
      const summary = await pipeline.execute({ targets: options.targets }, run, runs);
      runs.finishRun(runId, null);
      events.publish({ type: "run-finished", runId, durationMs: Date.now() - startedAt, usage: llmCalls.totalsOf(runId) });
      return summary;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      runs.finishRun(runId, message);
      events.publish({ type: "run-failed", runId, error: message });
      throw error;
    } finally {
      database.close();
    }
  }
}
