import type { RunRepository } from "../storage/RunRepository";
import type { RunEvent, RunEventListener } from "./RunEvent";

/** Writes every event of one run to the database, so each step can be replayed later. */
export class EventRecorder implements RunEventListener {
  constructor(
    private readonly runId: string,
    private readonly runs: RunRepository,
  ) {}

  handle(event: RunEvent): void {
    this.runs.recordEvent(this.runId, event);
  }
}
