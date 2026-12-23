import type { Codebase } from "../domain/Codebase";
import type { Entrypoint, EntrypointCandidate } from "../domain/Entrypoint";

/** The final list of entrypoints of a run. */
export class EntrypointCatalog {
  private constructor(readonly entrypoints: Entrypoint[]) {}

  /**
   * Cleans up what the detectors reported and gives every entrypoint an id:
   * - one handler registered for several routes becomes one entrypoint,
   * - a "database layer" entrypoint is dropped when its file already holds other entrypoints
   *   (the same code would be analyzed twice).
   */
  static build(candidates: EntrypointCandidate[], codebase: Codebase): EntrypointCatalog {
    const merged = new Map<string, EntrypointCandidate>();
    for (const candidate of candidates) {
      if (!codebase.fileAt(candidate.file)) continue;
      const key = `${candidate.file}:${candidate.line}:${candidate.kind}`;
      const existing = merged.get(key);
      merged.set(key, existing ? EntrypointCatalog.combine(existing, candidate) : candidate);
    }

    const filesWithHandlers = new Set(
      [...merged.values()].filter((candidate) => candidate.kind !== "database").map((candidate) => candidate.file),
    );
    const kept = [...merged.values()]
      .filter((candidate) => candidate.kind !== "database" || !filesWithHandlers.has(candidate.file))
      .sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line);

    return new EntrypointCatalog(
      kept.map((candidate, index) => ({
        ...candidate,
        id: `EP-${String(index + 1).padStart(3, "0")}`,
        language: codebase.fileAt(candidate.file)!.language,
      })),
    );
  }

  byId(id: string): Entrypoint | undefined {
    return this.entrypoints.find((entrypoint) => entrypoint.id === id);
  }

  private static combine(first: EntrypointCandidate, second: EntrypointCandidate): EntrypointCandidate {
    const names = first.name.split(", ");
    const details = [first.details, second.details].filter(Boolean);
    return {
      ...first,
      name: names.includes(second.name) ? first.name : `${first.name}, ${second.name}`,
      details: details.length > 0 ? [...new Set(details)].join("; ") : null,
    };
  }
}
