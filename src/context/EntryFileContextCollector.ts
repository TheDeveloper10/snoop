import type { Codebase } from "../domain/Codebase";
import type { Entrypoint } from "../domain/Entrypoint";
import { EntrypointContext, type ContextFile } from "../domain/EntrypointContext";
import { ContextCollector } from "./ContextCollector";

/**
 * The smallest possible context: the file that holds the entrypoint's code and, when the
 * entrypoint is registered elsewhere, the file that registers it (it shows the route and its middleware).
 * This is the starting point of every other collector.
 */
export class EntryFileContextCollector extends ContextCollector {
  async collect(entrypoint: Entrypoint, codebase: Codebase): Promise<EntrypointContext> {
    const context = new EntrypointContext(entrypoint);

    const entryFile = codebase.fileAt(entrypoint.file);
    if (entryFile) context.add({ file: entryFile, depth: 0, reason: "contains the entrypoint", addedBy: "rules" });

    const registrationFile = entrypoint.registration && codebase.fileAt(entrypoint.registration.file);
    if (registrationFile) {
      const reason = `registers the entrypoint at line ${entrypoint.registration!.line}`;
      context.add({ file: registrationFile, depth: 1, reason, addedBy: "rules" });
    }
    return context;
  }

  extend(_context: EntrypointContext, _addedFiles: ContextFile[], _codebase: Codebase): void {
    // Nothing to follow: this collector knows no relations between files.
  }
}
