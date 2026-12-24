import { z } from "zod";
import type { EntrypointContext } from "../domain/EntrypointContext";
import type { CandidateFinding } from "../domain/Finding";
import { Agent } from "./Agent";
import { PromptBuilder } from "./PromptBuilder";
import { CHECKS_IN_CALLERS, HOW_TO_READ_CODE, HOW_TO_WRITE, SEVERITY_SCALE } from "./sharedInstructions";

export interface CriticInput {
  context: EntrypointContext;
  findings: CandidateFinding[];
}

export const criticAnswerSchema = z.object({
  reviews: z
    .array(
      z.object({
        findingId: z.string().describe("The id of the reviewed finding, exactly as given."),
        verdict: z.enum(["keep", "reject"]),
        reason: z.string().describe("Why you keep or reject it, in 1-3 short sentences that name the deciding code."),
        severity: z.number().describe("The severity the finding deserves, 1-10. Repeat the analyzer's value when it is right."),
        exploitation: z
          .string()
          .describe("Brief, concrete exploitation steps. Repeat the analyzer's text when it is right, otherwise correct it."),
      }),
    )
    .describe("Exactly one review for every finding you were given."),
});
export type CriticAnswer = z.infer<typeof criticAnswerSchema>;

/** Checks the analyzer's findings for one entrypoint against the code and decides which are meaningful. */
export class CriticAgent extends Agent<CriticInput, CriticAnswer> {
  readonly name = "critic";
  protected readonly answerSchema = criticAnswerSchema;

  protected systemPrompt(): string {
    return `
You are a strict reviewer of security reports. Another engineer (the analyzer) read the code of one entrypoint and reported bugs and vulnerabilities. Analyzers make mistakes: they report things the code does not do, they miss a check that blocks the attack, and they grade too high.

# Your task
You get the entrypoint, the analyzer's findings as JSON, and the same source files the analyzer read.
Check every finding against the code and decide: keep it or reject it. Do not add new findings.

${HOW_TO_READ_CODE}

# When to reject a finding
- The code does not do what the finding says, or the lines it points at do not exist.
- A check, an encoding or a parameterized query on the path really stops the attack. Verify this in the code; a name or a comment that promises safety is not a check.
- The only proof is a comment, a name or an assumption about code that is not in the files.
- It is about style, missing tests, performance or general advice, not about a concrete flaw.
- It repeats another finding in the list. Keep the better one and reject the other.
- The input that is needed cannot come from outside (for example a constant, or a value only the server sets).
- It says a login, permission or ownership check is missing in a model class or helper function, but the code that calls it is not in the files (see below).

${CHECKS_IN_CALLERS}

# When to keep a finding
Keep it when you can follow the path in the code from the input to the faulty statement, even when the analyzer's text is imperfect.
Then correct what is wrong: give the severity it deserves and fix the exploitation steps when they would not work as written.

${SEVERITY_SCALE}

${HOW_TO_WRITE}
`;
  }

  protected userPrompt({ context, findings }: CriticInput): string {
    return new PromptBuilder()
      .json("entrypoint", context.entrypoint)
      .json("analyzer_findings", findings.map(({ id, finding }) => ({ findingId: id, ...finding })))
      .code(context.files)
      .build();
  }
}
