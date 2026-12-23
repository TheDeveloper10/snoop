import { Codebase } from "../../src/domain/Codebase";
import type { EntrypointCandidate } from "../../src/domain/Entrypoint";
import { SourceFile } from "../../src/domain/SourceFile";
import { LanguageRegistry } from "../../src/languages/LanguageRegistry";
import { CodebaseLoader } from "../../src/workspace/CodebaseLoader";
import { FileFilter } from "../../src/workspace/FileFilter";
import { LanguageCatalog } from "../../src/workspace/LanguageCatalog";

export const SAMPLE_PROJECT = `${import.meta.dir}/../../samples/vulnerable-shop`.replaceAll("\\", "/");

export const languages = LanguageRegistry.withBuiltInLanguages();

/** Builds a codebase from file contents, without touching the disk. */
export function codebaseOf(files: Record<string, string>): Codebase {
  const catalog = new LanguageCatalog();
  const filter = new FileFilter();
  const sourceFiles = Object.entries(files).map(([path, content]) => {
    const language = catalog.detect(path);
    if (!language) throw new Error(`Unknown language for ${path}`);
    return new SourceFile(path, `/repo/${path}`, language.name, language.role, filter.isTest(path), content);
  });
  return new Codebase([{ label: "repo", directory: "/repo" }], sourceFiles, []);
}

export function loadSampleProject(): Codebase {
  return new CodebaseLoader(languages.supportedLanguages).load([SAMPLE_PROJECT]);
}

export function entrypointsOf(codebase: Codebase): EntrypointCandidate[] {
  const intelligence = languages.open(codebase);
  return codebase.codeFiles.flatMap((file) => intelligence.findEntrypoints(file));
}

/** "kind name @ file:line" for every entrypoint, sorted: compact to compare in a test. */
export function describeEntrypoints(codebase: Codebase): string[] {
  return entrypointsOf(codebase)
    .map((entrypoint) => `${entrypoint.kind} ${entrypoint.name} @ ${entrypoint.file}:${entrypoint.line}`)
    .sort();
}

export function dependenciesOf(codebase: Codebase, path: string): string[] {
  const file = codebase.fileAt(path);
  if (!file) throw new Error(`No such file: ${path}`);
  return languages.open(codebase).findDependencies(file).map((dependency) => dependency.file.path).sort();
}
