import { DependencySet, type FileDependency } from "../LanguageSupport";
import type { JavaFile } from "./JavaFile";
import type { JavaProject } from "./JavaProject";

/** A base type with more sub-types than this is too generic to follow. */
const MAX_SUB_TYPES_TO_FOLLOW = 5;

/** Finds the files a Java file depends on. */
export class JavaDependencyResolver {
  constructor(private readonly project: JavaProject) {}

  resolve(file: JavaFile): FileDependency[] {
    const dependencies = new DependencySet(file.source);
    this.addImports(file, dependencies);
    this.addMentionedTypes(file, file.packageName, "same package", dependencies); // visible without an import
    this.addImplementations(file, dependencies);
    return dependencies.toList();
  }

  private addImports(file: JavaFile, dependencies: DependencySet): void {
    for (const javaImport of file.imports) {
      const simpleName = javaImport.name.split(".").pop()!;
      const declaringFile = this.project.fileDeclaring(javaImport.name)?.source;
      if (javaImport.isWildcard) {
        // `import com.acme.model.*` names a package; `import static com.acme.Util.*` names a class.
        dependencies.add(declaringFile, `imported ${javaImport.name}.*`, [simpleName]);
        this.addMentionedTypes(file, javaImport.name, `imported ${javaImport.name}.*`, dependencies);
      } else {
        dependencies.add(declaringFile, `imported ${javaImport.name}`, [simpleName]);
      }
    }
  }

  /** Adds the files of a package whose types the file mentions by name. */
  private addMentionedTypes(file: JavaFile, packageName: string, reason: string, dependencies: DependencySet): void {
    for (const candidate of this.project.filesInPackage(packageName)) {
      const mentioned = candidate.types.filter((type) => file.identifiers.has(type.name)).map((type) => type.name);
      if (mentioned.length > 0) dependencies.add(candidate.source, `${reason}, uses ${mentioned[0]}`, mentioned);
    }
  }

  /**
   * Callers usually depend on an interface (dependency injection), while the code that runs
   * is in the class that implements it. So an interface or abstract class pulls in its sub-types.
   */
  private addImplementations(file: JavaFile, dependencies: DependencySet): void {
    for (const type of file.types) {
      if (type.kind !== "interface" && !type.isAbstract) continue;
      const subTypeFiles = this.project.filesExtending(type.name);
      if (subTypeFiles.length > MAX_SUB_TYPES_TO_FOLLOW) continue;
      for (const subTypeFile of subTypeFiles) dependencies.add(subTypeFile.source, `implements ${type.name}`);
    }
  }
}
