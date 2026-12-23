/** How busy the agent pool is at one moment. */
export interface AgentPoolStatus {
  running: number;
  queued: number;
}

/** Totals of all model calls of a run. */
export interface LlmUsageTotals {
  calls: number;
  failedCalls: number;
  promptTokens: number;
  completionTokens: number;
  /** null when the provider does not report costs. */
  costUsd: number | null;
}

/**
 * Everything that happens during a run is announced as one of these events.
 * The console shows them and the database stores them, so both always tell the same story.
 */
export type RunEvent =
  | { type: "run-started"; runId: string; targets: string[]; databasePath: string }
  /** `alongside` names the phase before, when this phase starts on its results without waiting for it to finish. */
  | { type: "phase-started"; phase: string; position: number; totalPhases: number; alongside?: string }
  | { type: "step"; phase: string; message: string }
  | { type: "work-progress"; phase: string; unit: string; done: number; failed: number; total: number }
  | { type: "agent-started"; agent: string; subject: string; pool: AgentPoolStatus }
  | { type: "agent-finished"; agent: string; subject: string; succeeded: boolean; durationMs: number; pool: AgentPoolStatus }
  | { type: "phase-finished"; phase: string; position: number; totalPhases: number; durationMs: number; summary: string }
  | { type: "phase-failed"; phase: string; position: number; totalPhases: number; error: string }
  | { type: "run-finished"; runId: string; durationMs: number; usage: LlmUsageTotals }
  | { type: "run-failed"; runId: string; error: string };

export interface RunEventListener {
  handle(event: RunEvent): void;
}
