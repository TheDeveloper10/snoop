import type { Codebase } from "../domain/Codebase";
import type { EntrypointCandidate } from "../domain/Entrypoint";
import type { SourceFile } from "../domain/SourceFile";
import { GoLanguageSupport } from "./go/GoLanguageSupport";
import { JavaLanguageSupport } from "./java/JavaLanguageSupport";
import type { FileDependency, LanguageSupport } from "./LanguageSupport";
import { PhpLanguageSupport } from "./php/PhpLanguageSupport";
import { TypeScriptLanguageSupport } from "./typescript/TypeScriptLanguageSupport";

/** Builds the language support for one codebase (it indexes the codebase once). */
export type LanguageSupportFactory = (codebase: Codebase) => LanguageSupport;

/**
 * Answers code questions about one codebase by asking the language that owns the file.
 * Files in a language without rules get empty answers.
 */
export class CodeIntelligence {
  constructor(private readonly supports: LanguageSupport[]) {}

  findEntrypoints(file: SourceFile): EntrypointCandidate[] {
    return this.supportFor(file)?.findEntrypoints(file) ?? [];
  }

  findDependencies(file: SourceFile): FileDependency[] {
    return this.supportFor(file)?.findDependencies(file) ?? [];
  }

  /** Falls back to the file's folder when the language has no notion of packages we know. */
  namespaceOf(file: SourceFile): string {
    const namespace = this.supportFor(file)?.namespaceOf(file);
    if (namespace) return namespace;
    const lastSlash = file.path.lastIndexOf("/");
    return lastSlash === -1 ? "" : file.path.slice(0, lastSlash);
  }

  private supportFor(file: SourceFile): LanguageSupport | undefined {
    return this.supports.find((support) => support.handles(file));
  }
}

/** The list of languages that have deterministic rules. Add new languages here. */
export class LanguageRegistry {
  private readonly opened = new WeakMap<Codebase, CodeIntelligence>();

  constructor(
    private readonly languageNames: readonly string[],
    private readonly factories: LanguageSupportFactory[],
  ) {}

  static withBuiltInLanguages(): LanguageRegistry {
    return new LanguageRegistry(
      ["Go", "Java", "TypeScript", "JavaScript", "PHP"],
      [
        (codebase) => new GoLanguageSupport(codebase),
        (codebase) => new JavaLanguageSupport(codebase),
        (codebase) => new TypeScriptLanguageSupport(codebase),
        (codebase) => new PhpLanguageSupport(codebase),
      ],
    );
  }

  get supportedLanguages(): ReadonlySet<string> {
    return new Set(this.languageNames);
  }

  /** Indexing a codebase is costly, so it happens once per codebase. */
  open(codebase: Codebase): CodeIntelligence {
    let intelligence = this.opened.get(codebase);
    if (!intelligence) {
      intelligence = new CodeIntelligence(this.factories.map((createSupport) => createSupport(codebase)));
      this.opened.set(codebase, intelligence);
    }
    return intelligence;
  }
}
