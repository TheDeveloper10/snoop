import type { Codebase } from "../domain/Codebase";
import { EntrypointCatalog } from "../discovery/EntrypointCatalog";
import type { EntrypointDetector } from "../discovery/EntrypointDetector";
import { Phase } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";

/** Phase 2: finds every place where outside input enters the code. */
export class EntrypointDiscoveryPhase extends Phase<Codebase, EntrypointCatalog> {
  readonly name = "Entrypoint discovery";

  constructor(private readonly detector: EntrypointDetector) {
    super();
  }

  async run(codebase: Codebase, run: RunContext): Promise<EntrypointCatalog> {
    const candidates = await this.detector.detect(codebase, [], run);
    return EntrypointCatalog.build(candidates, codebase);
  }

  summarize(catalog: EntrypointCatalog): string {
    const countByKind = new Map<string, number>();
    for (const { kind } of catalog.entrypoints) countByKind.set(kind, (countByKind.get(kind) ?? 0) + 1);
    const kinds = [...countByKind].map(([kind, count]) => `${count} ${kind}`).join(", ");
    return `${catalog.entrypoints.length} entrypoints${kinds ? ` (${kinds})` : ""}`;
  }
}
