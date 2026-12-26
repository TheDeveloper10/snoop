import type { LlmUsageTotals } from "../progress/RunEvent";
import type { SnoopDatabase } from "./SnoopDatabase";

/** One request to a model and what came back. */
export interface LlmCallRecord {
  runId: string;
  phaseRunId: number | null;
  agent: string;
  subject: string;
  attempt: number;
  model: string;
  effort: string;
  /** System prompt, messages and response schema, exactly as sent. */
  request: unknown;
  /** Raw response body; null when the call failed before a response arrived. */
  response: unknown;
  reasoning: string | null;
  content: string | null;
  error: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  reasoningTokens: number | null;
  costUsd: number | null;
  startedAt: string;
  durationMs: number;
}

/** The columns that add rows of llm_calls up to LlmUsageTotals, for every query that sums model usage. */
export const LLM_USAGE_TOTALS_SQL = `
  COUNT(llm_calls.id)                                 AS calls,
  COALESCE(SUM(llm_calls.error IS NOT NULL), 0)       AS failedCalls,
  COALESCE(SUM(llm_calls.prompt_tokens), 0)           AS promptTokens,
  COALESCE(SUM(llm_calls.completion_tokens), 0)       AS completionTokens,
  SUM(llm_calls.cost_usd)                             AS costUsd`;

/** Stores every query to a model and every response, including the model's thinking. */
export class LlmCallRepository {
  constructor(private readonly database: SnoopDatabase) {}

  record(call: LlmCallRecord): void {
    this.database.connection
      .query(
        `INSERT INTO llm_calls (
           run_id, phase_run_id, agent, subject, attempt, model, effort, request_json, response_json,
           reasoning, content, error, prompt_tokens, completion_tokens, reasoning_tokens, cost_usd, started_at, duration_ms
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        call.runId, call.phaseRunId, call.agent, call.subject, call.attempt, call.model, call.effort,
        JSON.stringify(call.request), call.response === null ? null : JSON.stringify(call.response),
        call.reasoning, call.content, call.error, call.promptTokens, call.completionTokens,
        call.reasoningTokens, call.costUsd, call.startedAt, call.durationMs,
      );
  }

  totalsOf(runId: string): LlmUsageTotals {
    const row = this.database.connection
      .query(`SELECT ${LLM_USAGE_TOTALS_SQL} FROM llm_calls WHERE run_id = ?`)
      .get(runId) as LlmUsageTotals;
    return row;
  }
}
