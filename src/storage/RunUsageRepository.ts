import type { LlmUsageTotals } from "../progress/RunEvent";
import type { SnoopDatabase } from "./SnoopDatabase";

/** What one finished phase took: its time and its model calls. */
export interface PhaseUsage extends LlmUsageTotals {
  phase: string;
  startedAt: Date;
  finishedAt: Date;
}

/** Time and model usage of a run, phase by phase in pipeline order. */
export interface RunUsage {
  startedAt: Date;
  phases: PhaseUsage[];
}

interface PhaseUsageRow extends LlmUsageTotals {
  phase: string;
  startedAt: string;
  finishedAt: string;
}

/** Reads how long the phases of a run took and what their model calls cost. */
export class RunUsageRepository {
  constructor(private readonly database: SnoopDatabase) {}

  /** Only completed phases are returned: a phase that still runs (the one that asks, for example) has no end time yet. */
  usageOf(runId: string): RunUsage {
    const run = this.database.connection.query("SELECT started_at AS startedAt FROM runs WHERE id = ?").get(runId) as
      | { startedAt: string }
      | null;
    if (!run) throw new Error(`Run ${runId} is not in the database.`);

    const rows = this.database.connection
      .query(
        `SELECT phase_runs.name                                     AS phase,
                phase_runs.started_at                               AS startedAt,
                phase_runs.finished_at                              AS finishedAt,
                COUNT(llm_calls.id)                                 AS calls,
                COALESCE(SUM(llm_calls.error IS NOT NULL), 0)       AS failedCalls,
                COALESCE(SUM(llm_calls.prompt_tokens), 0)           AS promptTokens,
                COALESCE(SUM(llm_calls.completion_tokens), 0)       AS completionTokens,
                SUM(llm_calls.cost_usd)                             AS costUsd
           FROM phase_runs
           LEFT JOIN llm_calls ON llm_calls.phase_run_id = phase_runs.id
          WHERE phase_runs.run_id = ? AND phase_runs.status = 'completed'
          GROUP BY phase_runs.id
          ORDER BY phase_runs.position`,
      )
      .all(runId) as PhaseUsageRow[];

    return {
      startedAt: new Date(run.startedAt),
      phases: rows.map((row) => ({ ...row, startedAt: new Date(row.startedAt), finishedAt: new Date(row.finishedAt) })),
    };
  }
}
