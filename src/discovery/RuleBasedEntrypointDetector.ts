import type { Codebase } from "../domain/Codebase";
import type { EntrypointCandidate } from "../domain/Entrypoint";
import type { LanguageRegistry } from "../languages/LanguageRegistry";
import type { RunContext } from "../pipeline/RunContext";
import { EntrypointDetector } from "./EntrypointDetector";

/** Finds entrypoints with the deterministic rules of each language: fast, free and repeatable. */
export class RuleBasedEntrypointDetector extends EntrypointDetector {
  constructor(private readonly languages: LanguageRegistry) {
    super();
  }

  async detect(codebase: Codebase, _alreadyFound: EntrypointCandidate[], run: RunContext): Promise<EntrypointCandidate[]> {
    const intelligence = this.languages.open(codebase);
    const found = codebase.codeFiles.flatMap((file) => intelligence.findEntrypoints(file));
    run.step(`Rules found ${found.length} entrypoints.`);
    return found;
  }
}
