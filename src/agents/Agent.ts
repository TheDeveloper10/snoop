import { z } from "zod";
import type { ChatMessage, LlmClient } from "../llm/LlmClient";
import type { RunContext } from "../pipeline/RunContext";
import type { AgentSettings } from "./AgentSettings";

/** How often an agent may correct an answer that is not valid JSON or does not fit the schema. */
const MAX_CORRECTIONS = 2;

export class AgentAnswerError extends Error {}

/**
 * An agent is a model with a fixed job: a system prompt, a way to describe its input,
 * and a schema its answer must follow. Every answer is structured JSON.
 *
 * To add an agent, extend this class and fill in the four abstract members.
 */
export abstract class Agent<TInput, TAnswer> {
  /** Shown in progress output and stored with every model call, e.g. "analyzer". */
  abstract readonly name: string;

  /** The shape of the answer. It is sent to the model as JSON Schema and used to validate the answer. */
  protected abstract readonly answerSchema: z.ZodType<TAnswer>;

  protected abstract systemPrompt(): string;

  protected abstract userPrompt(input: TInput): string;

  constructor(
    private readonly settings: AgentSettings,
    private readonly llm: LlmClient,
    /** Picks among several configured models. Replaceable so tests can decide the pick. */
    private readonly random: () => number = Math.random,
  ) {}

  /**
   * Asks the model and returns its validated answer.
   * `subject` says what the call is about (e.g. an entrypoint id); it labels the call in logs.
   */
  run(input: TInput, subject: string, run: RunContext): Promise<TAnswer> {
    return run.agentPool.run(this.name, subject, () => this.ask(input, subject, run));
  }

  private async ask(input: TInput, subject: string, run: RunContext): Promise<TAnswer> {
    const jsonSchema = this.answerJsonSchema();
    const messages: ChatMessage[] = [{ role: "user", content: this.userPrompt(input) }];
    // One model for the whole call: a correction goes back to the model that gave the answer.
    const model = this.pickModel();

    for (let correction = 0; ; correction++) {
      const response = await this.llm.complete({
        model,
        effort: this.settings.effort,
        temperature: this.settings.temperature,
        systemPrompt: `${this.systemPrompt().trim()}\n\n${this.answerFormatInstructions(jsonSchema)}`,
        messages,
        responseSchema: { name: `${this.name.replaceAll("-", "_")}_answer`, schema: jsonSchema },
        trace: { runId: run.runId, phaseRunId: run.phaseRunId, agent: this.name, subject },
      });

      const result = this.readAnswer(response.content);
      if (result.answer !== undefined) return result.answer;
      if (correction >= MAX_CORRECTIONS) {
        throw new AgentAnswerError(`The ${this.name} agent gave no usable answer for ${subject}: ${result.problem}`);
      }
      messages.push(
        { role: "assistant", content: response.content },
        { role: "user", content: `Your answer could not be used: ${result.problem}\nAnswer again with only the corrected JSON object.` },
      );
    }
  }

  /** With several models configured, each call uses a random one of them. */
  private pickModel(): string {
    const { models } = this.settings;
    return models[Math.floor(this.random() * models.length)];
  }

  private answerJsonSchema(): object {
    const { $schema, ...jsonSchema } = z.toJSONSchema(this.answerSchema) as Record<string, unknown>;
    return jsonSchema;
  }

  private answerFormatInstructions(jsonSchema: object): string {
    return [
      "# Answer format",
      "Answer with one JSON object and nothing else: no markdown, no code fence, no text before or after it.",
      "The object must follow this JSON Schema:",
      JSON.stringify(jsonSchema),
    ].join("\n");
  }

  private readAnswer(content: string): { answer?: TAnswer; problem?: string } {
    // Models without enforced structured output sometimes wrap the JSON in a code fence or a sentence.
    const firstBrace = content.indexOf("{");
    const lastBrace = content.lastIndexOf("}");
    if (firstBrace === -1 || lastBrace <= firstBrace) return { problem: "it contains no JSON object." };

    let json: unknown;
    try {
      json = JSON.parse(content.slice(firstBrace, lastBrace + 1));
    } catch (error) {
      return { problem: `it is not valid JSON (${error instanceof Error ? error.message : error}).` };
    }

    const parsed = this.answerSchema.safeParse(json);
    if (parsed.success) return { answer: parsed.data };
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
    return { problem: `it does not follow the schema: ${issues.slice(0, 10).join("; ")}` };
  }
}
