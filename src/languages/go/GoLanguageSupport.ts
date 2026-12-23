import type { Codebase } from "../../domain/Codebase";
import type { EntrypointCandidate } from "../../domain/Entrypoint";
import type { SourceFile } from "../../domain/SourceFile";
import { LanguageSupport, type FileDependency } from "../LanguageSupport";
import { GoDependencyResolver } from "./GoDependencyResolver";
import { GoEntrypointRules } from "./GoEntrypointRules";
import { GoProject } from "./GoProject";

export class GoLanguageSupport extends LanguageSupport {
  readonly languages = ["Go"];

  private readonly project: GoProject;
  private readonly entrypointRules: GoEntrypointRules;
  private readonly dependencyResolver: GoDependencyResolver;

  constructor(codebase: Codebase) {
    super();
    this.project = new GoProject(codebase);
    this.entrypointRules = new GoEntrypointRules(this.project);
    this.dependencyResolver = new GoDependencyResolver(this.project);
  }

  findEntrypoints(source: SourceFile): EntrypointCandidate[] {
    const file = this.project.fileOf(source);
    return file ? this.entrypointRules.find(file) : [];
  }

  findDependencies(source: SourceFile): FileDependency[] {
    const file = this.project.fileOf(source);
    return file ? this.dependencyResolver.resolve(file) : [];
  }

  namespaceOf(source: SourceFile): string {
    const file = this.project.fileOf(source);
    return file ? this.project.importPathOf(file) : "";
  }
}
