import type { RunRepository } from "../storage/RunRepository";
import type { Phase } from "./Phase";
import type { RunContext } from "./RunContext";

/**
 * Runs phases one after another; the output of one phase is the input of the next.
 *
 * The compiler checks that neighbours fit together, so a new phase can be put anywhere
 * in the chain as long as it accepts what the phase before it produces:
 *
 *   Pipeline.startingWith(a).then(b).then(c)
 */
export class Pipeline<TInput, TOutput> {
  private constructor(private readonly phases: Phase<any, any>[]) {}

  static startingWith<TFirstInput, TFirstOutput>(phase: Phase<TFirstInput, TFirstOutput>): Pipeline<TFirstInput, TFirstOutput> {
    return new Pipeline([phase]);
  }

  then<TNextOutput>(phase: Phase<TOutput, TNextOutput>): Pipeline<TInput, TNextOutput> {
    return new Pipeline([...this.phases, phase]);
  }

  get phaseNames(): string[] {
    return this.phases.map((phase) => phase.name);
  }

  /** Runs every phase and stores each phase's input and output. */
  async execute(input: TInput, run: RunContext, runs: RunRepository): Promise<TOutput> {
    const totalPhases = this.phases.length;
    let current: unknown = input;

    for (const [index, phase] of this.phases.entries()) {
      const position = index + 1;
      const phaseRunId = runs.startPhase(run.runId, position, phase.name, current);
      run.enterPhase(phase.name, phaseRunId);
      run.events.publish({ type: "phase-started", phase: phase.name, position, totalPhases });
      const startedAt = Date.now();

      try {
        const output = await phase.run(current, run);
        runs.completePhase(phaseRunId, output);
        run.outputs.record(phase, output);
        run.events.publish({
          type: "phase-finished", phase: phase.name, position, totalPhases,
          durationMs: Date.now() - startedAt, summary: phase.summarize(output),
        });
        current = output;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        runs.failPhase(phaseRunId, message);
        run.events.publish({ type: "phase-failed", phase: phase.name, position, totalPhases, error: message });
        throw error;
      }
    }
    return current as TOutput;
  }
}
