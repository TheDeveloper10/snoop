import { DependencySet, type FileDependency } from "../LanguageSupport";
import type { GoFile } from "./GoFile";
import type { GoProject } from "./GoProject";

/** An interface with more implementations than this is too generic to follow (think `Close()`). */
const MAX_IMPLEMENTATIONS_TO_FOLLOW = 3;

/**
 * Finds the files a Go file depends on.
 *
 * A Go import names a whole package, and files of one package see each other without imports.
 * Taking whole packages would make contexts huge, so only the files that declare
 * something the file actually mentions are returned.
 */
export class GoDependencyResolver {
  constructor(private readonly project: GoProject) {}

  resolve(file: GoFile): FileDependency[] {
    const dependencies = new DependencySet(file.source);
    this.addSamePackageFiles(file, dependencies);
    this.addImportedPackageFiles(file, dependencies);
    this.addInterfaceImplementations(file, dependencies);
    return dependencies.toList();
  }

  private addSamePackageFiles(file: GoFile, dependencies: DependencySet): void {
    const siblings = this.project.packageOf(file);
    for (const sibling of siblings) {
      if (sibling === file) continue;
      const usedNames = [...sibling.functions.keys(), ...sibling.values, ...sibling.types.map((type) => type.name)]
        .filter((name) => file.identifiers.has(name));
      if (usedNames.length === 0) continue;

      dependencies.add(sibling.source, `same package, declares ${usedNames[0]}`, usedNames);
      for (const type of sibling.types) {
        if (!file.identifiers.has(type.name)) continue;
        for (const methodFile of this.project.filesOfType(type.name, siblings)) {
          dependencies.add(methodFile.source, `same package, methods of ${type.name}`, [type.name]);
        }
      }
    }
  }

  private addImportedPackageFiles(file: GoFile, dependencies: DependencySet): void {
    for (const goImport of file.imports) {
      const packageFiles = this.project.resolveImport(goImport.path);
      if (!packageFiles || goImport.alias === "_") continue;

      if (goImport.alias === ".") {
        for (const packageFile of packageFiles) dependencies.add(packageFile.source, `dot-imported package ${goImport.path}`);
        continue;
      }

      const localName = this.project.localNameOf(goImport, packageFiles);
      const usedNames = new Set(
        [...file.code.text.matchAll(new RegExp(`\\b${localName}\\.([A-Za-z_]\\w*)`, "g"))].map((match) => match[1]),
      );
      for (const name of usedNames) {
        for (const packageFile of packageFiles) {
          if (packageFile.declares(name)) dependencies.add(packageFile.source, `declares ${localName}.${name}`, [name]);
        }
        for (const methodFile of this.project.filesOfType(name, packageFiles)) {
          dependencies.add(methodFile.source, `methods of ${localName}.${name}`, [name]);
        }
      }
    }
  }

  private addInterfaceImplementations(file: GoFile, dependencies: DependencySet): void {
    for (const type of file.types) {
      if (!type.interfaceMethods || type.interfaceMethods.length === 0) continue;
      const implementations = this.project.filesImplementing(type.interfaceMethods);
      if (implementations.length > MAX_IMPLEMENTATIONS_TO_FOLLOW) continue;
      for (const implementationFiles of implementations) {
        for (const implementationFile of implementationFiles) {
          dependencies.add(implementationFile.source, `implements ${type.name}`);
        }
      }
    }
  }
}
