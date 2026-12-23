import type { Codebase } from "../../domain/Codebase";
import type { EntrypointCandidate } from "../../domain/Entrypoint";
import type { SourceFile } from "../../domain/SourceFile";
import { LanguageSupport, type FileDependency } from "../LanguageSupport";
import { JavaDependencyResolver } from "./JavaDependencyResolver";
import { JavaEntrypointRules } from "./JavaEntrypointRules";
import { JavaProject } from "./JavaProject";

export class JavaLanguageSupport extends LanguageSupport {
  readonly languages = ["Java"];

  private readonly project: JavaProject;
  private readonly entrypointRules = new JavaEntrypointRules();
  private readonly dependencyResolver: JavaDependencyResolver;

  constructor(codebase: Codebase) {
    super();
    this.project = new JavaProject(codebase);
    this.dependencyResolver = new JavaDependencyResolver(this.project);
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
    return this.project.fileOf(source)?.packageName ?? "";
  }
}
