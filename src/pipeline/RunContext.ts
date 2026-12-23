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
    private readonly total: number,
  ) {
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

/** Everything that belongs to one run and is shared by its phases. */
export class RunContext {
  /** Outputs of the phases that already ran. */
  readonly outputs = new PhaseOutputs();
  private currentPhase: { name: string; phaseRunId: number | null } = { name: "", phaseRunId: null };

  constructor(
    readonly runId: string,
    readonly events: RunEventBus,
    readonly agentPool: AgentPool,
  ) {}

  /** Called by the pipeline when a phase starts. */
  enterPhase(name: string, phaseRunId: number | null): void {
    this.currentPhase = { name, phaseRunId };
  }

  get phaseName(): string {
    return this.currentPhase.name;
  }

  get phaseRunId(): number | null {
    return this.currentPhase.phaseRunId;
  }

  /** Reports one step of the current phase to the user and the database. */
  step(message: string): void {
    this.events.publish({ type: "step", phase: this.phaseName, message });
  }

  /** Starts a progress counter, e.g. `run.trackWork("entrypoints", 40)`. */
  trackWork(unit: string, total: number): WorkTracker {
    return new WorkTracker(this.events, this.phaseName, unit, total);
  }
}
