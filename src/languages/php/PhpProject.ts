import type { Codebase } from "../../domain/Codebase";
import type { SourceFile } from "../../domain/SourceFile";
import { PhpFile, type PhpType } from "./PhpFile";

/** A class, interface, trait or enum together with the file that declares it. */
export interface DeclaredType {
  file: PhpFile;
  type: PhpType;
}

/** Index of all PHP code in a codebase: which file declares which class, and who implements what. */
export class PhpProject {
  private readonly files = new Map<SourceFile, PhpFile>();
  private readonly byQualifiedName = new Map<string, DeclaredType>();
  private readonly bySimpleName = new Map<string, DeclaredType[]>();
  private readonly byNamespace = new Map<string, PhpFile[]>();
  /** Simple name of a super type -> files with a type that extends or implements it. */
  private readonly subTypeFiles = new Map<string, PhpFile[]>();
  /** Name of a function declared outside any type -> files that declare it. */
  private readonly functionFiles = new Map<string, PhpFile[]>();

  constructor(private readonly codebase: Codebase) {
    for (const source of codebase.files) {
      if (source.language !== "PHP" || source.isTest) continue;
      const file = new PhpFile(source);
      this.files.set(source, file);

      if (file.types.length > 0) this.append(this.byNamespace, file.namespace, file);
      for (const type of file.types) {
        this.byQualifiedName.set(file.qualifiedNameOf(type), { file, type });
        this.bySimpleName.set(type.name, [...(this.bySimpleName.get(type.name) ?? []), { file, type }]);
        for (const superType of type.superTypes) this.append(this.subTypeFiles, superType.split("\\").pop()!, file);
      }
      for (const phpFunction of file.functions) {
        if (phpFunction.owner === null) this.append(this.functionFiles, phpFunction.name, file);
      }
    }
  }

  fileOf(source: SourceFile): PhpFile | undefined {
    return this.files.get(source);
  }

  /** The class "App\Services\OrderService". */
  typeNamed(qualifiedName: string): DeclaredType | undefined {
    return this.byQualifiedName.get(qualifiedName);
  }

  /**
   * The class that `from` means by a name: found through its imports (also under an alias) and its namespace.
   *
   * Frameworks also accept names that PHP itself would not resolve, like Laravel's "UserController@show"
   * (relative to a controller namespace set elsewhere). Such a name is found when exactly one class fits.
   */
  resolveClass(from: PhpFile, className: string): DeclaredType | undefined {
    const declared = this.byQualifiedName.get(from.qualify(className));
    if (declared) return declared;

    const name = className.replace(/^\\/, "");
    const fitting = (this.bySimpleName.get(name.split("\\").pop()!) ?? []).filter(({ file, type }) =>
      `\\${file.qualifiedNameOf(type)}`.endsWith(`\\${name}`),
    );
    return fitting.length === 1 ? fitting[0] : undefined;
  }

  /** True when the type, or a class of this project that it extends, extends or implements a type with that simple name. */
  inherits(file: PhpFile, type: PhpType, superTypeName: string, visited = new Set<PhpType>()): boolean {
    if (visited.has(type)) return false;
    visited.add(type);
    return type.superTypes.some((superType) => {
      if (superType.split("\\").pop() === superTypeName) return true;
      const parent = this.resolveClass(file, superType);
      return parent !== undefined && this.inherits(parent.file, parent.type, superTypeName, visited);
    });
  }

  filesInNamespace(namespace: string): PhpFile[] {
    return this.byNamespace.get(namespace) ?? [];
  }

  filesExtending(typeName: string): PhpFile[] {
    return this.subTypeFiles.get(typeName) ?? [];
  }

  filesDeclaringFunction(name: string): PhpFile[] {
    return this.functionFiles.get(name) ?? [];
  }

  fileAtAbsolutePath(absolutePath: string): SourceFile | undefined {
    return this.codebase.fileAtAbsolutePath(absolutePath);
  }

  /** Files of any language whose path ends with the given one, e.g. "views/orders/show.blade.php". */
  filesEndingWith(path: string): SourceFile[] {
    return this.codebase.files.filter((file) => !file.isTest && `/${file.path}`.endsWith(`/${path}`));
  }

  private append(index: Map<string, PhpFile[]>, key: string, file: PhpFile): void {
    const files = index.get(key) ?? [];
    if (!files.includes(file)) files.push(file);
    index.set(key, files);
  }
}
