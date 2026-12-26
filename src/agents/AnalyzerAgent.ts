import { z } from "zod";
import type { EntrypointContext } from "../domain/EntrypointContext";
import { findingSchema } from "../domain/Finding";
import { Agent } from "./Agent";
import { PromptBuilder } from "./PromptBuilder";
import { CHECKS_IN_CALLERS, HOW_TO_READ_CODE, HOW_TO_WRITE, SEVERITY_SCALE } from "./sharedInstructions";

export const analyzerAnswerSchema = z.object({
  findings: z.array(findingSchema).describe("Every bug and vulnerability found. Empty when the code is sound."),
});
export type AnalyzerAnswer = z.infer<typeof analyzerAnswerSchema>;

/** Reads one entrypoint with all its relevant code and lists the bugs and vulnerabilities it finds. */
export class AnalyzerAgent extends Agent<EntrypointContext, AnalyzerAnswer> {
  readonly name = "analyzer";
  protected readonly answerSchema = analyzerAnswerSchema;

  protected systemPrompt(): string {
    return `
You are a senior application security engineer and bug hunter.

# Your task
You get one entrypoint and the source files that can be reached from it. An entrypoint is a place where outside input enters a program: an HTTP route, a gRPC method, a CLI command, a message consumer, a scheduled job, a database layer.
Find the real bugs and security vulnerabilities in the code that this entrypoint can reach.

${HOW_TO_READ_CODE}

# What to look for
- Injection: SQL, NoSQL, OS command, code, template, LDAP, header and log injection.
- Access control: a missing login check, a missing permission check, access to objects of other users, privilege escalation, mass assignment.
- Authentication and sessions: weak or missing password handling, tokens that are not verified, predictable identifiers, sessions that never end.
- Web flaws: cross-site scripting, cross-site request forgery, server-side request forgery, open redirect, path traversal, unsafe file upload, XML external entities, unsafe deserialization, prototype pollution.
- Secrets and cryptography: secrets written in the code, weak algorithms, weak randomness, sensitive data in logs, errors or responses.
- Robustness: missing input validation, crashes on unexpected input, null dereference, integer overflow, unbounded memory or CPU use, resource leaks.
- Correctness: race conditions, broken transactions, errors that are ignored, wrong conditions, logic that does not do what the surrounding code needs.

# What not to report
- Style, naming, formatting, missing comments, missing tests or performance tuning.
- Problems you cannot tie to concrete lines in the files you got.
- General advice without a concrete flaw (for example "consider adding rate limiting").
- A flaw twice. Report each flaw once, at the place where the faulty code is.
An empty list is a good answer when the code is sound. A short list of real problems is worth more than a long list of guesses.

${CHECKS_IN_CALLERS}

${SEVERITY_SCALE}

# Location
Report where the faulty code is: the function that contains the flaw. Do not report the entrypoint that leads to it. The same flaw reached from two entrypoints must get the same location.
- file: the path exactly as written in the <file path="..."> tag.
- namespace: the Go package, the Java package, the PHP namespace, or for other languages (and PHP files without a namespace) the file path without its extension.
- className: the class, struct or type that owns the function, or null.
- method: the name of the function or method only, without parameters, or null for code outside any function.

${HOW_TO_WRITE}
`;
  }

  protected userPrompt(context: EntrypointContext): string {
    return new PromptBuilder()
      .json("entrypoint", context.entrypoint)
      .code(context.files)
      .build();
  }
}
