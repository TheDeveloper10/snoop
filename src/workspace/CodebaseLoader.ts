import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, resolve } from "node:path";
import { Codebase, type AnalysisTarget, type LanguageShare } from "../domain/Codebase";
import { SourceFile } from "../domain/SourceFile";
import { FileFilter } from "./FileFilter";
import { FileLister } from "./FileLister";
import { LanguageCatalog } from "./LanguageCatalog";

const MAX_CODE_FILE_BYTES = 400_000;
const MAX_SUPPORTING_FILE_BYTES = 60_000;

export class TargetNotFoundError extends Error {
  constructor(target: string) {
    super(`Target folder does not exist: ${target}`);
  }
}

/** Reads the target folders from disk and detects the languages they are written in. */
export class CodebaseLoader {
  constructor(
    /** Names of the languages that have deterministic rules. */
    private readonly languagesWithRules: ReadonlySet<string>,
    private readonly lister = new FileLister(),
    private readonly filter = new FileFilter(),
    private readonly catalog = new LanguageCatalog(),
  ) {}

  load(targetPaths: string[]): Codebase {
    const targets = this.resolveTargets(targetPaths);
    const prefixWithLabel = targets.length > 1;
    const files = new Map<string, SourceFile>(); // by absolute path: overlapping targets load a file once

    for (const target of targets) {
      for (const relativePath of this.lister.list(target.directory)) {
        const absolutePath = `${target.directory}/${relativePath}`;
        if (files.has(absolutePath)) continue;

        const displayPath = prefixWithLabel ? `${target.label}/${relativePath}` : relativePath;
        const file = this.loadFile(relativePath, absolutePath, displayPath);
        if (file) files.set(absolutePath, file);
      }
    }

    const loaded = [...files.values()].sort((left, right) => left.path.localeCompare(right.path));
    return new Codebase(targets, loaded, this.measureLanguages(loaded));
  }

  private resolveTargets(targetPaths: string[]): AnalysisTarget[] {
    const targets: AnalysisTarget[] = [];
    for (const targetPath of targetPaths) {
      const directory = resolve(targetPath).replaceAll("\\", "/");
      if (!existsSync(directory) || !statSync(directory).isDirectory()) throw new TargetNotFoundError(targetPath);
      if (targets.some((target) => target.directory === directory)) continue;
      targets.push({ label: this.uniqueLabel(basename(directory), targets), directory });
    }
    return targets;
  }

  private uniqueLabel(wanted: string, taken: AnalysisTarget[]): string {
    let label = wanted;
    for (let suffix = 2; taken.some((target) => target.label === label); suffix++) label = `${wanted}-${suffix}`;
    return label;
  }

  private loadFile(relativePath: string, absolutePath: string, displayPath: string): SourceFile | null {
    if (this.filter.isIgnoredPath(relativePath)) return null;
    const language = this.catalog.detect(relativePath);
    if (!language) return null;

    let size: number;
    try {
      size = statSync(absolutePath).size;
    } catch {
      return null; // listed by git but deleted from disk
    }
    const sizeLimit = language.role === "code" ? MAX_CODE_FILE_BYTES : MAX_SUPPORTING_FILE_BYTES;
    if (size === 0 || size > sizeLimit) return null;

    const content = readFileSync(absolutePath, "utf8").replaceAll("\r\n", "\n");
    if (this.filter.isBinary(content) || this.filter.isGenerated(content)) return null;

    const isTest = this.filter.isTest(relativePath);
    return new SourceFile(displayPath, absolutePath, language.name, language.role, isTest, content);
  }

  private measureLanguages(files: SourceFile[]): LanguageShare[] {
    const totals = new Map<string, { files: number; bytes: number }>();
    for (const file of files) {
      if (file.role !== "code" || file.isTest) continue;
      const total = totals.get(file.language) ?? { files: 0, bytes: 0 };
      total.files += 1;
      total.bytes += file.content.length;
      totals.set(file.language, total);
    }

    const allBytes = [...totals.values()].reduce((sum, total) => sum + total.bytes, 0);
    return [...totals.entries()]
      .map(([language, total]) => ({
        language,
        files: total.files,
        bytes: total.bytes,
        percent: allBytes === 0 ? 0 : Math.round((total.bytes / allBytes) * 1000) / 10,
        hasRules: this.languagesWithRules.has(language),
      }))
      .sort((left, right) => right.bytes - left.bytes);
  }
}
