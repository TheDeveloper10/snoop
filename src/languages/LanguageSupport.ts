import type { EntrypointCandidate } from "../domain/Entrypoint";
import type { SourceFile } from "../domain/SourceFile";

/** A file that another file needs in order to be understood. */
export interface FileDependency {
  file: SourceFile;
  /** Short explanation, e.g. "imported" or "implements UserStore". */
  reason: string;
  /** The names through which the depending file refers to this one, e.g. the imported functions. */
  symbols: string[];
}

/** Collects the dependencies of one file; a file found twice is kept once, with all its symbols. */
export class DependencySet {
  private readonly found = new Map<SourceFile, { reason: string; symbols: Set<string> }>();

  constructor(private readonly owner: SourceFile) {}

  add(file: SourceFile | undefined, reason: string, symbols: string[] = []): void {
    if (!file || file === this.owner) return;
    const existing = this.found.get(file);
    if (existing) for (const symbol of symbols) existing.symbols.add(symbol);
    else this.found.set(file, { reason, symbols: new Set(symbols) });
  }

  toList(): FileDependency[] {
    return [...this.found].map(([file, { reason, symbols }]) => ({ file, reason, symbols: [...symbols] }));
  }
}

/**
 * The deterministic knowledge about one programming language.
 *
 * To support a new language with rules, extend this class and add it to the LanguageRegistry.
 * Languages without a LanguageSupport still work: the scout agent covers them.
 */
export abstract class LanguageSupport {
  /** Language names (as in LanguageCatalog) this class knows. */
  abstract readonly languages: readonly string[];

  handles(file: SourceFile): boolean {
    return this.languages.includes(file.language);
  }

  /** Entrypoints whose code lives in this file or that are registered in this file. */
  abstract findEntrypoints(file: SourceFile): EntrypointCandidate[];

  /** The project files this file directly depends on. */
  abstract findDependencies(file: SourceFile): FileDependency[];

  /** Package/module name of the file. It is the first part of a finding's line-independent identifier. */
  abstract namespaceOf(file: SourceFile): string;
}
