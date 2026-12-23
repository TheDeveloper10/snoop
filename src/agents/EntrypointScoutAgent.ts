import { z } from "zod";
import { ENTRYPOINT_KINDS, type EntrypointCandidate } from "../domain/Entrypoint";
import type { SourceFile } from "../domain/SourceFile";
import { Agent } from "./Agent";
import { PromptBuilder } from "./PromptBuilder";
import { HOW_TO_READ_CODE } from "./sharedInstructions";

export interface EntrypointScoutInput {
  files: SourceFile[];
  /** Entrypoints the deterministic rules already found in these files. */
  alreadyFound: EntrypointCandidate[];
}

export const entrypointScoutAnswerSchema = z.object({
  entrypoints: z
    .array(
      z.object({
        file: z.string().describe("Path of the file that contains the entrypoint code, exactly as in its <file path=...> tag."),
        line: z.number().describe("Line where the handler function or method starts."),
        symbol: z.string().nullable().describe("Name of the handler function or method (Class.method for methods), or null."),
        kind: z.enum(ENTRYPOINT_KINDS),
        name: z.string().describe('Short name, for example "POST /orders", "command import" or "OrderRepository (database layer)".'),
        reason: z.string().describe("One short sentence: why outside input enters here."),
      }),
    )
    .describe("Entrypoints that are in the files and not in the already-found list. Empty when there are none."),
});
export type EntrypointScoutAnswer = z.infer<typeof entrypointScoutAnswerSchema>;

/** Finds entrypoints the deterministic rules missed: unknown frameworks, unusual patterns, languages without rules. */
export class EntrypointScoutAgent extends Agent<EntrypointScoutInput, EntrypointScoutAnswer> {
  readonly name = "entrypoint-scout";
  protected readonly answerSchema = entrypointScoutAnswerSchema;

  protected systemPrompt(): string {
    return `
You map the attack surface of a codebase.

# Your task
You get some source files and a list of entrypoints that an automatic scanner already found in them.
Find the entrypoints the scanner missed. An entrypoint is code that receives input from outside the program:
- http: a route handler, controller action, middleware that handles requests, webhook, server action.
- grpc, graphql, websocket: a service method, resolver or message handler.
- cli: a command or script that reads arguments, environment or standard input.
- message-consumer: a handler for a queue, topic or event bus.
- scheduled-job: a job run by a timer or cron that processes stored or external data.
- serverless: a cloud function handler.
- database: a repository, DAO or module that builds and runs database queries (one entrypoint per class or file).
- main: the function that starts the program.
- other: any other place where outside data enters (file import, socket read, deserialization of external data).

# Rules
- Report the place where the handler code is, not the line that only registers it.
- Do not repeat an entrypoint from the already-found list, also not under another name.
- Do not report helpers, services or utilities that are only called by other code of the project. They are reached through an entrypoint; they are not one.
- Do not report tests, examples or type definitions.
- An empty list is the right answer when the scanner found everything, or when the files hold no entrypoints.

${HOW_TO_READ_CODE}
`;
  }

  protected userPrompt({ files, alreadyFound }: EntrypointScoutInput): string {
    return new PromptBuilder()
      .json("already_found", alreadyFound.map(({ file, line, symbol, kind, name }) => ({ file, line, symbol, kind, name })))
      .code(files.map((file) => ({ file, depth: 1, reason: "", addedBy: "rules" as const })))
      .build();
  }
}
