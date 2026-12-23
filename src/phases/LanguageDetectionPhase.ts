import type { Codebase } from "../domain/Codebase";
import { Phase } from "../pipeline/Phase";
import type { RunContext } from "../pipeline/RunContext";
import type { CodebaseLoader } from "../workspace/CodebaseLoader";

/** What the user asked for on the command line. */
export interface AnalysisRequest {
  /** The --target folders. */
  targets: string[];
}

/** Phase 1: loads the target folders and detects which languages they are written in. */
export class LanguageDetectionPhase extends Phase<AnalysisRequest, Codebase> {
  readonly name = "Language detection";

  constructor(private readonly loader: CodebaseLoader) {
    super();
  }

  async run(request: AnalysisRequest, run: RunContext): Promise<Codebase> {
    const codebase = this.loader.load(request.targets);
    if (codebase.codeFiles.length === 0) throw new Error("No source code was found in the target folders.");

    for (const { language, files, percent, hasRules } of codebase.languages) {
      const coverage = hasRules ? "rules + scout agent" : "scout agent only";
      run.step(`${language}: ${files} files, ${percent}% of the code (${coverage})`);
    }
    return codebase;
  }

  summarize(codebase: Codebase): string {
    const languages = codebase.languages.map(({ language, percent }) => `${language} ${percent}%`).join(", ");
    return `${codebase.codeFiles.length} source files: ${languages}`;
  }
}
