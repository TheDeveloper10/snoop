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
