import type { RunRepository } from "../storage/RunRepository";
import type { EarlyStartPhase, EarlyWork, Phase, StreamingPhase } from "./Phase";
import type { RunContext } from "./RunContext";

/** The "part" type of a pipeline whose last phase does not hand over parts. */
declare const nothingHandedOver: unique symbol;
type NoParts = typeof nothingHandedOver;

interface Step {
  phase: Phase<any, any>;
  /** True when the phase starts on the parts of the phase before it instead of waiting for it. */
  startsEarly: boolean;
}

/**
 * Runs phases one after another; the output of one phase is the input of the next.
 *
 * The compiler checks that neighbours fit together, so a new phase can be put anywhere
 * in the chain as long as it accepts what the phase before it produces:
 *
 *   Pipeline.startingWith(a).then(b).then(c)
 *
 * Two neighbours can also work at the same time. When `b` hands over its output part by
 * part (a StreamingPhase) and `c` can start on single parts (an EarlyStartPhase),
 *
 *   Pipeline.startingWith(a).then(b).thenWithoutWaiting(c)
 *
 * lets `c` work on every part the moment `b` has it, while `b` is still running.
 */
export class Pipeline<TInput, TOutput, TPart = NoParts> {
  private constructor(private readonly steps: Step[]) {}

  static startingWith<TFirstInput, TFirstPart, TFirstOutput>(phase: StreamingPhase<TFirstInput, TFirstPart, TFirstOutput>): Pipeline<TFirstInput, TFirstOutput, TFirstPart>;
  static startingWith<TFirstInput, TFirstOutput>(phase: Phase<TFirstInput, TFirstOutput>): Pipeline<TFirstInput, TFirstOutput>;
  static startingWith(phase: Phase<any, any>): Pipeline<any, any, any> {
    return new Pipeline([{ phase, startsEarly: false }]);
  }

  then<TNextPart, TNextOutput>(phase: StreamingPhase<TOutput, TNextPart, TNextOutput>): Pipeline<TInput, TNextOutput, TNextPart>;
  then<TNextOutput>(phase: Phase<TOutput, TNextOutput>): Pipeline<TInput, TNextOutput>;
  then(phase: Phase<any, any>): Pipeline<any, any, any> {
    return new Pipeline([...this.steps, { phase, startsEarly: false }]);
  }

  /**
   * Adds a phase that does not wait for the previous phase to finish: it gets every part of
   * that phase's output as soon as the part is ready. Only compiles after a StreamingPhase
   * that hands over the kind of part this phase accepts.
   */
  thenWithoutWaiting<TNextOutput>(phase: EarlyStartPhase<TPart, TOutput, TNextOutput>): Pipeline<TInput, TNextOutput> {
    return new Pipeline([...this.steps, { phase, startsEarly: true }]);
  }

  get phaseNames(): string[] {
    return this.steps.map((step) => step.phase.name);
  }

  /** Runs every phase and stores each phase's input and output. */
  async execute(input: TInput, run: RunContext, runs: RunRepository): Promise<TOutput> {
    let current: unknown = input;

    for (let index = 0; index < this.steps.length; index++) {
      const position = index + 1;
      const phase = this.steps[index].phase;
      const follower = this.steps[index + 1]?.startsEarly ? this.steps[index + 1].phase : null;

      if (follower) {
        current = await this.runTogether(phase as StreamingPhase<any, any, any>, follower as EarlyStartPhase<any, any, any>, position, current, run, runs);
        index++; // the follower has run as well
      } else {
        current = await this.runAlone(phase, position, current, run, runs);
      }
    }
    return current as TOutput;
  }

  private async runAlone(phase: Phase<any, any>, position: number, input: unknown, run: RunContext, runs: RunRepository): Promise<unknown> {
    const record = new PhaseRecord(phase, position, this.steps.length, run, runs);
    record.inputIs(input);
    try {
      return record.completedWith(await phase.run(input, record.run));
    } catch (error) {
      throw record.failedWith(error);
    }
  }

  /** Runs a phase and the phase after it at the same time: every finished part goes straight to the second one. */
  private async runTogether(
    producer: StreamingPhase<any, any, any>,
    consumer: EarlyStartPhase<any, any, any>,
    position: number,
    input: unknown,
    run: RunContext,
    runs: RunRepository,
  ): Promise<unknown> {
    const producing = new PhaseRecord(producer, position, this.steps.length, run, runs);
    const consuming = new PhaseRecord(consumer, position + 1, this.steps.length, run, runs, producer.name);
    producing.inputIs(input);

    // Whichever of the two fails, the other one is closed as well: no phase is left behind as "running".
    let earlyWork: EarlyWork<any, any, any>;
    try {
      earlyWork = consumer.startEarly(consuming.run);
    } catch (error) {
      producing.failedWith(new Error(`Not run because ${consumer.name} could not start.`));
      throw consuming.failedWith(error);
    }

    let produced: unknown;
    try {
      produced = await producer.runAndHandOver(input, producing.run, (part) => earlyWork.accept(part));
    } catch (error) {
      consuming.failedWith(new Error(`Stopped because ${producer.name} failed.`));
      throw producing.failedWith(error);
    }
    producing.completedWith(produced);

    consuming.inputIs(produced);
    try {
      return consuming.completedWith(await earlyWork.finish(produced));
    } catch (error) {
      throw consuming.failedWith(error);
    }
  }
}

/** The bookkeeping of one running phase: its database row, its events and its own view of the run. */
class PhaseRecord {
  /** The run as this phase sees it: steps and model calls made through it are filed under this phase. */
  readonly run: RunContext;
  private readonly phaseRunId: number;
  private readonly startedAt = Date.now();

  constructor(
    private readonly phase: Phase<any, any>,
    private readonly position: number,
    private readonly totalPhases: number,
    run: RunContext,
    private readonly runs: RunRepository,
    /** The phase this one works alongside, when it starts early. */
    alongside?: string,
  ) {
    this.phaseRunId = runs.startPhase(run.runId, position, phase.name);
    this.run = run.forPhase(phase.name, this.phaseRunId);
    run.events.publish({ type: "phase-started", phase: phase.name, position, totalPhases, ...(alongside && { alongside }) });
  }

  inputIs(input: unknown): void {
    this.runs.recordPhaseInput(this.phaseRunId, input);
  }

  completedWith<TOutput>(output: TOutput): TOutput {
    this.runs.completePhase(this.phaseRunId, output);
    this.run.outputs.record(this.phase, output);
    this.run.events.publish({
      type: "phase-finished", phase: this.phase.name, position: this.position, totalPhases: this.totalPhases,
      durationMs: Date.now() - this.startedAt, summary: this.phase.summarize(output),
    });
    return output;
  }

  /** Records the failure and returns the error, so the caller can throw it on. */
  failedWith(error: unknown): unknown {
    const message = error instanceof Error ? error.message : String(error);
    this.runs.failPhase(this.phaseRunId, message);
    this.run.events.publish({
      type: "phase-failed", phase: this.phase.name, position: this.position, totalPhases: this.totalPhases, error: message,
    });
    return error;
  }
}
