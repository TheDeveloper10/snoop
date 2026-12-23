import type { Codebase } from "../../domain/Codebase";
import type { EntrypointCandidate } from "../../domain/Entrypoint";
import type { SourceFile } from "../../domain/SourceFile";
import { LanguageSupport, type FileDependency } from "../LanguageSupport";
import { PhpCallableResolver } from "./PhpCallableResolver";
import { PhpDependencyResolver } from "./PhpDependencyResolver";
import { PhpEntrypointRules } from "./PhpEntrypointRules";
import { PhpProject } from "./PhpProject";
import { PhpRouterRules } from "./PhpRouterRules";

export class PhpLanguageSupport extends LanguageSupport {
  readonly languages = ["PHP"];

  private readonly project: PhpProject;
  private readonly entrypointRules: PhpEntrypointRules;
  private readonly dependencyResolver: PhpDependencyResolver;

  constructor(codebase: Codebase) {
    super();
    this.project = new PhpProject(codebase);
    const callables = new PhpCallableResolver(this.project);
    this.entrypointRules = new PhpEntrypointRules(this.project, new PhpRouterRules(this.project, callables), callables);
    this.dependencyResolver = new PhpDependencyResolver(this.project);
  }

  findEntrypoints(source: SourceFile): EntrypointCandidate[] {
    const file = this.project.fileOf(source);
    return file ? this.entrypointRules.find(file) : [];
  }

  findDependencies(source: SourceFile): FileDependency[] {
    const file = this.project.fileOf(source);
    return file ? this.dependencyResolver.resolve(file) : [];
  }

  /** The PHP namespace. A file without one (a plain script) is its own namespace: its path without the extension. */
  namespaceOf(source: SourceFile): string {
    return this.project.fileOf(source)?.namespace || source.path.replace(/(\.blade)?\.\w+$/, "");
  }
}
