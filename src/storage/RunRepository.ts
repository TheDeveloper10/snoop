import type { RunEvent } from "../progress/RunEvent";
import { timestamp, type SnoopDatabase } from "./SnoopDatabase";

/** Stores runs, their phases (with full input and output) and their events. */
export class RunRepository {
  constructor(private readonly database: SnoopDatabase) {}

  startRun(runId: string, targets: string[], settings: object): void {
    this.database.connection
      .query("INSERT INTO runs (id, status, started_at, targets_json, settings_json) VALUES (?, 'running', ?, ?, ?)")
      .run(runId, timestamp(), JSON.stringify(targets), JSON.stringify(settings));
  }

  finishRun(runId: string, error: string | null): void {
    this.database.connection
      .query("UPDATE runs SET status = ?, finished_at = ?, error = ? WHERE id = ?")
      .run(error ? "failed" : "completed", timestamp(), error, runId);
  }

  /** Returns the id of the new phase run. */
  startPhase(runId: string, position: number, name: string, input: unknown): number {
    const result = this.database.connection
      .query("INSERT INTO phase_runs (run_id, position, name, status, started_at, input_json) VALUES (?, ?, ?, 'running', ?, ?)")
      .run(runId, position, name, timestamp(), JSON.stringify(input ?? null));
    return Number(result.lastInsertRowid);
  }

  completePhase(phaseRunId: number, output: unknown): void {
    this.database.connection
      .query("UPDATE phase_runs SET status = 'completed', finished_at = ?, output_json = ? WHERE id = ?")
      .run(timestamp(), JSON.stringify(output ?? null), phaseRunId);
  }

  failPhase(phaseRunId: number, error: string): void {
    this.database.connection
      .query("UPDATE phase_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ?")
      .run(timestamp(), error, phaseRunId);
  }

  recordEvent(runId: string, event: RunEvent): void {
    this.database.connection
      .query("INSERT INTO run_events (run_id, occurred_at, type, payload_json) VALUES (?, ?, ?, ?)")
      .run(runId, timestamp(), event.type, JSON.stringify(event));
  }
}
