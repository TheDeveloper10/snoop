import type { FileRole } from "../domain/SourceFile";

interface LanguageDefinition {
  name: string;
  role: FileRole;
  extensions?: string[];
  /** Exact file names, for files without a telling extension. */
  fileNames?: string[];
}

const DEFINITIONS: LanguageDefinition[] = [
  { name: "Go", role: "code", extensions: [".go"] },
  { name: "Java", role: "code", extensions: [".java"] },
  { name: "TypeScript", role: "code", extensions: [".ts", ".tsx", ".mts", ".cts"] },
  { name: "JavaScript", role: "code", extensions: [".js", ".jsx", ".mjs", ".cjs"] },
  { name: "Python", role: "code", extensions: [".py"] },
  { name: "C#", role: "code", extensions: [".cs"] },
  { name: "Kotlin", role: "code", extensions: [".kt", ".kts"] },
  { name: "Scala", role: "code", extensions: [".scala"] },
  { name: "Ruby", role: "code", extensions: [".rb"] },
  { name: "PHP", role: "code", extensions: [".php", ".phtml"] },
  { name: "Rust", role: "code", extensions: [".rs"] },
  { name: "C", role: "code", extensions: [".c", ".h"] },
  { name: "C++", role: "code", extensions: [".cc", ".cpp", ".cxx", ".hpp", ".hh"] },
  { name: "Swift", role: "code", extensions: [".swift"] },
  { name: "Dart", role: "code", extensions: [".dart"] },
  { name: "Elixir", role: "code", extensions: [".ex", ".exs"] },
  { name: "Shell", role: "code", extensions: [".sh", ".bash"] },
  { name: "Vue", role: "code", extensions: [".vue"] },
  { name: "Svelte", role: "code", extensions: [".svelte"] },

  { name: "SQL", role: "supporting", extensions: [".sql"] },
  { name: "YAML", role: "supporting", extensions: [".yml", ".yaml"] },
  { name: "JSON", role: "supporting", extensions: [".json"] },
  { name: "TOML", role: "supporting", extensions: [".toml"] },
  { name: "XML", role: "supporting", extensions: [".xml"] },
  { name: "Properties", role: "supporting", extensions: [".properties"] },
  { name: "Protocol Buffers", role: "supporting", extensions: [".proto"] },
  { name: "GraphQL", role: "supporting", extensions: [".graphql", ".gql"] },
  { name: "Twig", role: "supporting", extensions: [".twig"] },
  { name: "Go module", role: "supporting", fileNames: ["go.mod"] },
  { name: "Dockerfile", role: "supporting", fileNames: ["Dockerfile"] },
];

export interface DetectedLanguage {
  name: string;
  role: FileRole;
}

/** Maps a file name to the language it is written in. */
export class LanguageCatalog {
  private readonly byExtension = new Map<string, DetectedLanguage>();
  private readonly byFileName = new Map<string, DetectedLanguage>();

  constructor() {
    for (const { name, role, extensions = [], fileNames = [] } of DEFINITIONS) {
      for (const extension of extensions) this.byExtension.set(extension, { name, role });
      for (const fileName of fileNames) this.byFileName.set(fileName, { name, role });
    }
  }

  /** Returns undefined for files that are not source code or useful supporting files. */
  detect(path: string): DetectedLanguage | undefined {
    const fileName = path.slice(path.lastIndexOf("/") + 1);
    const byName = this.byFileName.get(fileName);
    if (byName) return byName;

    const dot = fileName.lastIndexOf(".");
    if (dot <= 0) return undefined;
    return this.byExtension.get(fileName.slice(dot).toLowerCase());
  }
}
