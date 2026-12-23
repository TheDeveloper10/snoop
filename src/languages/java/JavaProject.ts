import type { Codebase } from "../../domain/Codebase";
import type { SourceFile } from "../../domain/SourceFile";
import { JavaFile } from "./JavaFile";

/** Index of all Java code in a codebase: which file declares which type, and who implements what. */
export class JavaProject {
  private readonly files = new Map<SourceFile, JavaFile>();
  private readonly byQualifiedName = new Map<string, JavaFile>();
  private readonly byPackage = new Map<string, JavaFile[]>();
  /** Simple name of a super type -> files with a type that extends or implements it. */
  private readonly subTypeFiles = new Map<string, JavaFile[]>();

  constructor(codebase: Codebase) {
    for (const source of codebase.files) {
      if (source.language !== "Java" || source.isTest) continue;
      const file = new JavaFile(source);
      this.files.set(source, file);

      for (const qualifiedName of file.qualifiedTypeNames) this.byQualifiedName.set(qualifiedName, file);
      this.append(this.byPackage, file.packageName, file);
      for (const type of file.types) {
        for (const superType of type.superTypes) this.append(this.subTypeFiles, superType.split(".").pop()!, file);
      }
    }
  }

  fileOf(source: SourceFile): JavaFile | undefined {
    return this.files.get(source);
  }

  /** The file that declares "com.acme.UserService" (or its outer class, for nested types). */
  fileDeclaring(qualifiedName: string): JavaFile | undefined {
    const exact = this.byQualifiedName.get(qualifiedName);
    if (exact) return exact;
    const lastDot = qualifiedName.lastIndexOf(".");
    return lastDot === -1 ? undefined : this.byQualifiedName.get(qualifiedName.slice(0, lastDot));
  }

  filesInPackage(packageName: string): JavaFile[] {
    return this.byPackage.get(packageName) ?? [];
  }

  filesExtending(typeName: string): JavaFile[] {
    return this.subTypeFiles.get(typeName) ?? [];
  }

  private append(index: Map<string, JavaFile[]>, key: string, file: JavaFile): void {
    const files = index.get(key) ?? [];
    if (!files.includes(file)) files.push(file);
    index.set(key, files);
  }
}
