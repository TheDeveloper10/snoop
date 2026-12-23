import type { RunContext } from "./RunContext";

/**
 * One step of the analysis. A phase turns its input into its output and knows nothing
 * about the phases around it, so phases can be added, removed, reordered and tested alone.
 *
 * The input is the output of the previous phase. Results of older phases are available
 * through `run.outputs.of(SomePhase)`.
 *
 * Input and output are stored in the database as JSON, so they must serialize cleanly
 * (classes that hold large data define `toJSON()`).
 */
export abstract class Phase<TInput, TOutput> {
  /** Shown in the progress output and stored in the database. */
  abstract readonly name: string;

  abstract run(input: TInput, run: RunContext): Promise<TOutput>;

  /** One line that tells the user what the phase produced. */
  abstract summarize(output: TOutput): string;
}

/**
 * A phase whose output is made of parts that become ready one by one (for example one
 * analysis per entrypoint). It hands each part over the moment it is ready, so the next
 * phase does not have to wait for the whole output: see `Pipeline.thenWithoutWaiting`.
 */
export abstract class StreamingPhase<TInput, TPart, TOutput> extends Phase<TInput, TOutput> {
  /** Does the work of the phase and calls `handOver` with every part as soon as it is ready. */
  abstract runAndHandOver(input: TInput, run: RunContext, handOver: (part: TPart) => void): Promise<TOutput>;

  run(input: TInput, run: RunContext): Promise<TOutput> {
    return this.runAndHandOver(input, run, () => {});
  }
}

/** The work a phase started before its whole input existed. */
export interface EarlyWork<TPart, TInput, TOutput> {
  /** Takes one part of the future input and starts working on it. Does not wait and does not throw. */
  accept(part: TPart): void;

  /** Called with the whole input once it exists. Waits for the started work and builds the output. */
  finish(input: TInput): Promise<TOutput>;
}

/**
 * A phase that can start on parts of its input before the whole input exists.
 * Put after a StreamingPhase with `Pipeline.thenWithoutWaiting`, it works while that phase
 * is still running. Put anywhere else (or run alone), it behaves like any other phase.
 */
export abstract class EarlyStartPhase<TPart, TInput, TOutput> extends Phase<TInput, TOutput> {
  abstract startEarly(run: RunContext): EarlyWork<TPart, TInput, TOutput>;

  /** The parts of a complete input, for when the phase runs after the previous one has finished. */
  protected abstract partsOf(input: TInput): TPart[];

  run(input: TInput, run: RunContext): Promise<TOutput> {
    const work = this.startEarly(run);
    for (const part of this.partsOf(input)) work.accept(part);
    return work.finish(input);
  }
}
