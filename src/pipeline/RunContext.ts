import type { RunEventBus } from "../progress/RunEventBus";
import type { AgentPool } from "./AgentPool";
import { PhaseOutputs } from "./PhaseOutputs";

/** Counts finished items of a phase and announces the progress. */
export class WorkTracker {
  private done = 0;
  private failed = 0;

  constructor(
    private readonly events: RunEventBus,
    private readonly phase: string,
    private readonly unit: string,
    private total: number,
  ) {
    this.announce();
  }

  /** For work whose size is not known at the start: one more item has arrived. */
  expectOneMore(): void {
    this.total++;
    this.announce();
  }

  itemSucceeded(): void {
    this.done++;
    this.announce();
  }

  itemFailed(): void {
    this.failed++;
    this.announce();
  }

  private announce(): void {
    this.events.publish({
      type: "work-progress", phase: this.phase, unit: this.unit, done: this.done, failed: this.failed, total: this.total,
    });
  }
}

/**
 * Everything that belongs to one run and is shared by its phases.
 *
 * Every phase gets its own copy (`forPhase`), so steps, progress and model calls are filed
 * under the right phase even when two phases work at the same time.
 */
export class RunContext {
  constructor(
    readonly runId: string,
    readonly events: RunEventBus,
    readonly agentPool: AgentPool,
    /** Outputs of the phases that already ran. Shared by all phases of the run. */
    readonly outputs = new PhaseOutputs(),
    private readonly phase: { name: string; phaseRunId: number | null } = { name: "", phaseRunId: null },
  ) {}

  /** The same run, seen by one phase. Called by the pipeline when a phase starts. */
  forPhase(name: string, phaseRunId: number | null): RunContext {
    return new RunContext(this.runId, this.events, this.agentPool, this.outputs, { name, phaseRunId });
  }

  get phaseName(): string {
    return this.phase.name;
  }

  get phaseRunId(): number | null {
    return this.phase.phaseRunId;
  }

  /** Reports one step of the current phase to the user and the database. */
  step(message: string): void {
    this.events.publish({ type: "step", phase: this.phaseName, message });
  }

  /** Starts a progress counter, e.g. `run.trackWork("entrypoints", 40)`. Without a total, items are announced one by one. */
  trackWork(unit: string, total = 0): WorkTracker {
    return new WorkTracker(this.events, this.phaseName, unit, total);
  }
}
