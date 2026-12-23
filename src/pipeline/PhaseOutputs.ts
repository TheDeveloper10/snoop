import type { Phase } from "./Phase";

type PhaseType<TOutput> = abstract new (...constructorArguments: any[]) => Phase<any, TOutput>;

/** The outputs of the phases that already ran, looked up by phase class. */
export class PhaseOutputs {
  private readonly recorded: Array<{ phaseType: Function; output: unknown }> = [];

  record<TOutput>(phase: Phase<any, TOutput>, output: TOutput): void {
    this.recorded.push({ phaseType: phase.constructor, output });
  }

  /** For running one phase on its own (tests, accuracy checks): supplies the output of an earlier phase. */
  provide<TOutput>(phaseType: PhaseType<TOutput>, output: TOutput): void {
    this.recorded.push({ phaseType, output });
  }

  of<TOutput>(phaseType: PhaseType<TOutput>): TOutput {
    const entry = this.recorded.findLast(
      (candidate) => candidate.phaseType === phaseType || candidate.phaseType.prototype instanceof phaseType,
    );
    if (!entry) throw new Error(`The output of ${phaseType.name} is needed, but that phase has not run.`);
    return entry.output as TOutput;
  }
}
