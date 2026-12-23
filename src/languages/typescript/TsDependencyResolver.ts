import { DependencySet, type FileDependency } from "../LanguageSupport";
import type { TsFile } from "./TsFile";
import type { TsProject } from "./TsProject";

/** Finds the files a TypeScript/JavaScript file depends on: everything it imports from the project. */
export class TsDependencyResolver {
  constructor(private readonly project: TsProject) {}

  resolve(file: TsFile): FileDependency[] {
    const dependencies = new DependencySet(file.source);
    for (const { specifier, names } of file.imports) {
      const localNames = [...file.bindings]
        .filter(([, binding]) => binding.specifier === specifier)
        .map(([localName]) => localName);
      for (const dependency of this.project.resolveImport(file.source, specifier, names)) {
        dependencies.add(dependency, `imported as "${specifier}"`, localNames);
      }
    }
    return dependencies.toList();
  }
}
