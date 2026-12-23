import type { Codebase } from "../../domain/Codebase";
import type { EntrypointCandidate } from "../../domain/Entrypoint";
import type { SourceFile } from "../../domain/SourceFile";
import { LanguageSupport, type FileDependency } from "../LanguageSupport";
import { TsDependencyResolver } from "./TsDependencyResolver";
import { TsEntrypointRules } from "./TsEntrypointRules";
import { TsProject } from "./TsProject";

/** TypeScript and JavaScript share one module system and the same frameworks, so one class covers both. */
export class TypeScriptLanguageSupport extends LanguageSupport {
  readonly languages = ["TypeScript", "JavaScript"];

  private readonly project: TsProject;
  private readonly entrypointRules: TsEntrypointRules;
  private readonly dependencyResolver: TsDependencyResolver;

  constructor(codebase: Codebase) {
    super();
    this.project = new TsProject(codebase);
    this.entrypointRules = new TsEntrypointRules(this.project);
    this.dependencyResolver = new TsDependencyResolver(this.project);
  }

  findEntrypoints(source: SourceFile): EntrypointCandidate[] {
    const file = this.project.fileOf(source);
    return file ? this.entrypointRules.find(file) : [];
  }

  findDependencies(source: SourceFile): FileDependency[] {
    const file = this.project.fileOf(source);
    return file ? this.dependencyResolver.resolve(file) : [];
  }

  /** A TypeScript module is a file, so the namespace is the file path without its extension. */
  namespaceOf(source: SourceFile): string {
    return source.path.replace(/\.[cm]?[jt]sx?$/, "");
  }
}
