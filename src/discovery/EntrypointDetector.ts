import type { Codebase } from "../domain/Codebase";
import type { EntrypointCandidate } from "../domain/Entrypoint";
import type { RunContext } from "../pipeline/RunContext";

/** A way of finding entrypoints. Detectors are chained: each one adds what the ones before it missed. */
export abstract class EntrypointDetector {
  /** Returns the entrypoints this detector finds that are not in `alreadyFound`. */
  abstract detect(codebase: Codebase, alreadyFound: EntrypointCandidate[], run: RunContext): Promise<EntrypointCandidate[]>;
}
