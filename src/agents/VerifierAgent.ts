import { z } from "zod";
import type { Entrypoint } from "../domain/Entrypoint";
import type { ContextFile } from "../domain/EntrypointContext";
import type { MergedFinding } from "../domain/Finding";
import { Agent } from "./Agent";
import { PromptBuilder } from "./PromptBuilder";
import { CHECKS_IN_CALLERS, HOW_TO_READ_CODE, HOW_TO_WRITE, SEVERITY_SCALE } from "./sharedInstructions";

export interface VerifierInput {
  finding: MergedFinding;
  /** The entrypoints from which the flaw was reported. */
  entrypoints: Entrypoint[];
  files: ContextFile[];
}

export const verifierAnswerSchema = z.object({
  verdict: z.enum(["confirmed", "rejected"]).describe('"confirmed" only when the code you read proves the flaw.'),
  confidence: z.enum(["high", "medium", "low"]).describe("How sure you are of the verdict."),
  reason: z.string().describe("The deciding facts in the code, in 1-4 short sentences."),
  title: z.string().describe("Final short name of the problem, at most 12 words."),
  severity: z.number().describe("Final severity, whole number from 1 to 10."),
  description: z.string().describe("Final text: what is wrong, in 1-4 short sentences."),
  exploitation: z.string().describe("Final text: brief, concrete steps to exploit it or to trigger the bug."),
  recommendation: z.string().describe("Final text: how to fix it, in 1-3 short sentences."),
});
export type VerifierAnswer = z.infer<typeof verifierAnswerSchema>;

/** Takes the final decision for one merged finding: does it go into the report? */
export class VerifierAgent extends Agent<VerifierInput, VerifierAnswer> {
  readonly name = "verifier";
  protected readonly answerSchema = verifierAnswerSchema;

  protected systemPrompt(): string {
    return `
You are the last reviewer before a security report goes to the development team. Every false alarm in the report costs the team time and trust; every real flaw you drop stays in production.

# Your task
You get one finding as JSON, the entrypoints it was reported from, and the source files around it.
Decide if the finding goes into the report. Do your own check from zero: do not rely on the finding's text being right.

1. Find the faulty statement the finding points at. Does it exist and does it do what the finding says?
2. Follow the data backwards from that statement to an entrypoint. Can a value from outside really arrive there?
3. Look for everything on the way that could stop it: validation, encoding, parameterized queries, permission checks, type conversions, framework defaults visible in the code.
4. Try the exploitation steps in your head. Would they work against this code as written?

Answer "confirmed" only when steps 1-4 hold with the code you can see. Answer "rejected" when the flaw is not there, is blocked, or rests on a guess about code you cannot see.

${CHECKS_IN_CALLERS}
When a finding says such a check is missing in a model class or helper function and you cannot see the code that calls it, answer "rejected". Do not confirm it with a note that the caller is unknown.
When the check is missing in the handler where the request arrives, a router or framework that the code does not name is not a reason to reject.
When the handler names code that can hold the check and you cannot read the body of that code, answer "rejected" and name that code in your reason.

${HOW_TO_READ_CODE}

# The final text
For a confirmed finding you write the text that goes into the report: title, description, exploitation and recommendation. Start from the finding's text and correct everything that is inexact. Name the real functions, parameters and files. For a rejected finding, repeat the given text.

${SEVERITY_SCALE}

${HOW_TO_WRITE}
`;
  }

  protected userPrompt({ finding, entrypoints, files }: VerifierInput): string {
    return new PromptBuilder()
      .json("finding", { identity: finding.identity, ...finding.finding })
      .json("reported_from_entrypoints", entrypoints)
      .code(files)
      .build();
  }
}
