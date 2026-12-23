import type { Codebase } from "../domain/Codebase";
import type { Entrypoint } from "../domain/Entrypoint";
import type { ContextFile, EntrypointContext } from "../domain/EntrypointContext";
import type { RunContext } from "../pipeline/RunContext";

/** A way of gathering the code that is relevant for one entrypoint. */
export abstract class ContextCollector {
  abstract collect(entrypoint: Entrypoint, codebase: Codebase, run: RunContext): Promise<EntrypointContext>;

  /** Called after files were added to a context by someone else: adds what those files directly depend on. */
  abstract extend(context: EntrypointContext, addedFiles: ContextFile[], codebase: Codebase): void;
}
