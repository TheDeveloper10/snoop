import type { Codebase } from "../domain/Codebase";
import type { EntrypointCandidate } from "../domain/Entrypoint";
import type { RunContext } from "../pipeline/RunContext";
import { EntrypointDetector } from "./EntrypointDetector";

/**
 * Runs detectors one after another. Each detector is told what the earlier ones found
 * and adds only what is new. "Hybrid" discovery is the chain [rules, scout agent].
 */
export class EntrypointDetectorChain extends EntrypointDetector {
  constructor(private readonly detectors: EntrypointDetector[]) {
    super();
  }

  async detect(codebase: Codebase, alreadyFound: EntrypointCandidate[], run: RunContext): Promise<EntrypointCandidate[]> {
    const found: EntrypointCandidate[] = [];
    for (const detector of this.detectors) {
      found.push(...(await detector.detect(codebase, [...alreadyFound, ...found], run)));
    }
    return found;
  }
}
