import type { EntrypointScoutAgent } from "../agents/EntrypointScoutAgent";
import type { Codebase } from "../domain/Codebase";
import type { EntrypointCandidate } from "../domain/Entrypoint";
import type { SourceFile } from "../domain/SourceFile";
import type { RunContext } from "../pipeline/RunContext";
import { settleAll } from "../pipeline/settleAll";
import { EntrypointDetector } from "./EntrypointDetector";

/** Two reports within this many lines in one file are the same entrypoint. */
const SAME_ENTRYPOINT_LINE_DISTANCE = 2;

/**
 * Lets the scout agent read the code, a batch of files at a time, and report the entrypoints
 * that are not known yet. This covers frameworks and languages the rules do not know.
 */
export class LlmEntrypointDetector extends EntrypointDetector {
  constructor(
    private readonly scout: EntrypointScoutAgent,
    /** How much code (estimated tokens) one scout call reads. */
    private readonly batchTokens: number,
  ) {
    super();
  }

  async detect(codebase: Codebase, alreadyFound: EntrypointCandidate[], run: RunContext): Promise<EntrypointCandidate[]> {
    const batches = this.splitIntoBatches(codebase.codeFiles);
    const work = run.trackWork("file batches", batches.length);

    const outcomes = await settleAll(batches, work, async (batch) => {
      const paths = new Set(batch.map((file) => file.path));
      const knownInBatch = alreadyFound.filter((entrypoint) => paths.has(entrypoint.file));
      const subject = `files ${batch[0].path} .. ${batch[batch.length - 1].path}`;
      const answer = await this.scout.run({ files: batch, alreadyFound: knownInBatch }, subject, run);
      return answer.entrypoints
        .filter((reported) => paths.has(reported.file)) // the model may only report files it has read
        .map((reported): EntrypointCandidate => ({
          kind: reported.kind,
          name: reported.name,
          file: reported.file,
          line: this.clampLine(reported.line, codebase.fileAt(reported.file)!),
          symbol: reported.symbol,
          registration: null,
          details: reported.reason,
          source: "llm",
        }))
        .filter((candidate) => !knownInBatch.some((known) => this.isSameEntrypoint(known, candidate)));
    });

    const found = outcomes.flatMap((outcome) => (outcome.succeeded ? outcome.result : []));
    const failures = outcomes.filter((outcome) => !outcome.succeeded).length;
    run.step(`Scout agent found ${found.length} more entrypoints.${failures ? ` ${failures} file batches failed.` : ""}`);
    return found;
  }

  /** Keeps neighbouring files together, so a batch usually holds one module. */
  private splitIntoBatches(files: SourceFile[]): SourceFile[][] {
    const batches: SourceFile[][] = [];
    let current: SourceFile[] = [];
    let currentTokens = 0;

    for (const file of files) {
      if (current.length > 0 && currentTokens + file.estimatedTokens > this.batchTokens) {
        batches.push(current);
        current = [];
        currentTokens = 0;
      }
      current.push(file);
      currentTokens += file.estimatedTokens;
    }
    if (current.length > 0) batches.push(current);
    return batches;
  }

  private clampLine(line: number, file: SourceFile): number {
    return Math.min(file.lines.length, Math.max(1, Math.round(line)));
  }

  private isSameEntrypoint(known: EntrypointCandidate, candidate: EntrypointCandidate): boolean {
    if (known.file !== candidate.file) return false;
    const sameSymbol = known.symbol !== null && candidate.symbol !== null && this.shortName(known.symbol) === this.shortName(candidate.symbol);
    return sameSymbol || Math.abs(known.line - candidate.line) <= SAME_ENTRYPOINT_LINE_DISTANCE;
  }

  /** "UserController.create" and "create" name the same method. */
  private shortName(symbol: string): string {
    return symbol.split(".").pop()!.toLowerCase();
  }
}
