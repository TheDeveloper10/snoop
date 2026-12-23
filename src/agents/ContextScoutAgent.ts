import { z } from "zod";
import type { EntrypointContext } from "../domain/EntrypointContext";
import { Agent } from "./Agent";
import { PromptBuilder } from "./PromptBuilder";
import { HOW_TO_READ_CODE } from "./sharedInstructions";

export interface ContextScoutInput {
  context: EntrypointContext;
  /** Paths of project files that are not in the context yet. */
  otherProjectFiles: string[];
}

export const contextScoutAnswerSchema = z.object({
  missingFiles: z
    .array(
      z.object({
        path: z.string().describe("A path copied exactly from the other_project_files list."),
        reason: z.string().describe("One short sentence: what the collected code calls or needs from this file."),
      }),
    )
    .describe("Files that must be added. Empty when the collected code is complete."),
});
export type ContextScoutAnswer = z.infer<typeof contextScoutAnswerSchema>;

/** Finds files an entrypoint needs that the import graph did not reach (dependency injection, reflection, config, ...). */
export class ContextScoutAgent extends Agent<ContextScoutInput, ContextScoutAnswer> {
  readonly name = "context-scout";
  protected readonly answerSchema = contextScoutAnswerSchema;

  protected systemPrompt(): string {
    return `
You prepare code for a security review.

# Your task
You get one entrypoint, the source files that were collected for it, and the paths of the other files of the project.
A reviewer will read the collected files to find bugs and vulnerabilities that can be reached from this entrypoint.
Name the files that are missing: files with code this entrypoint runs, which are not collected yet.

# What is typically missing
- The class that implements an interface the collected code calls (dependency injection).
- Middleware, filters, guards or interceptors that run before the handler (authentication, validation).
- A function that is called but whose body is in no collected file.
- Database queries, SQL files or mappers the code runs.
- Configuration that decides security behaviour (security settings, CORS, route protection).

# Rules
- Use only paths from the other_project_files list, copied exactly.
- Add a file only when the collected code really uses it. You pick by path, so pick files whose path clearly matches a name the collected code uses.
- Do not add tests, documentation, build scripts, or files that only look related.
- Fewer files are better: every extra file makes the review slower and less exact. An empty list is the right answer when nothing is missing.

${HOW_TO_READ_CODE}
`;
  }

  protected userPrompt({ context, otherProjectFiles }: ContextScoutInput): string {
    return new PromptBuilder()
      .json("entrypoint", context.entrypoint)
      .json("other_project_files", otherProjectFiles)
      .code(context.files)
      .build();
  }
}
