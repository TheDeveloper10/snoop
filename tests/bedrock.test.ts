import { describe, expect, test } from "bun:test";
import type { ConverseCommandInput, ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import { BedrockClient } from "../src/llm/BedrockClient";
import { LlmError, type LlmRequest } from "../src/llm/LlmClient";
import { RetryingLlmClient } from "../src/llm/RetryingLlmClient";

const request: LlmRequest = {
  model: "global.anthropic.claude-opus-5-6",
  effort: "high",
  temperature: null,
  systemPrompt: "system",
  messages: [
    { role: "user", content: "hello" },
    { role: "assistant", content: "not json" },
    { role: "user", content: "again, as JSON" },
  ],
  responseSchema: { name: "answer", schema: { type: "object" } },
  trace: { runId: "r", phaseRunId: null, agent: "analyzer", subject: "EP-001" },
};

const success = {
  output: {
    message: {
      role: "assistant",
      content: [{ reasoningContent: { reasoningText: { text: "I thought about it." } } }, { text: '{"ok":true}' }],
    },
  },
  stopReason: "end_turn",
  usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
} as ConverseCommandOutput;

/** An AWS error as the SDK throws it. */
function awsError(name: string, message: string, httpStatusCode?: number): Error {
  return Object.assign(new Error(message), { name, $metadata: { httpStatusCode } });
}

/** A Bedrock that answers from a queue (an Error in the queue is thrown) and remembers what was sent. */
function fakeBedrock(answers: Array<ConverseCommandOutput | Error>) {
  const sent: ConverseCommandInput[] = [];
  const converse = async (input: ConverseCommandInput) => {
    sent.push(input);
    const next = answers.shift()!;
    if (next instanceof Error) throw next;
    return next;
  };
  return { converse, sent };
}

describe("BedrockClient", () => {
  test("sends a Converse request with schema and effort, and reads answer, thinking and usage", async () => {
    const { converse, sent } = fakeBedrock([success]);
    const response = await new BedrockClient(converse).complete(request);

    expect(sent[0]).toEqual({
      modelId: "global.anthropic.claude-opus-5-6",
      system: [{ text: "system" }],
      messages: [
        { role: "user", content: [{ text: "hello" }] },
        { role: "assistant", content: [{ text: "not json" }] },
        { role: "user", content: [{ text: "again, as JSON" }] },
      ],
      outputConfig: {
        textFormat: { type: "json_schema", structure: { jsonSchema: { name: "answer", schema: '{"type":"object"}' } } },
        effort: "high",
      },
    });
    expect(response).toMatchObject({
      content: '{"ok":true}',
      reasoning: "I thought about it.",
      promptTokens: 120,
      completionTokens: 30,
      costUsd: null, // Bedrock does not report prices
    });
  });

  test("a temperature is only sent when one is configured, and 'none' sends no effort", async () => {
    const { converse, sent } = fakeBedrock([success, success]);
    const client = new BedrockClient(converse);
    await client.complete({ ...request, temperature: 0.2 });
    await client.complete({ ...request, effort: "none" });

    expect(sent[0].inferenceConfig).toEqual({ temperature: 0.2 });
    expect(sent[1].inferenceConfig).toBeUndefined();
    expect(sent[1].outputConfig).toEqual({ textFormat: expect.anything() });
  });

  test("a model that rejects the effort or the schema is asked again without it, and that is remembered", async () => {
    const { converse, sent } = fakeBedrock([
      awsError("ValidationException", "This model does not support the effort parameter.", 400),
      awsError("ValidationException", "outputConfig.textFormat is not supported by this model.", 400),
      success,
      success,
    ]);
    const client = new RetryingLlmClient(new BedrockClient(converse), 4, async () => {});

    expect((await client.complete(request)).content).toBe('{"ok":true}');
    expect(sent[0].outputConfig).toMatchObject({ effort: "high", textFormat: expect.anything() });
    expect(sent[1].outputConfig).toEqual({ textFormat: expect.anything() });
    expect(sent[2].outputConfig).toBeUndefined();

    await client.complete(request);
    expect(sent[3].outputConfig).toBeUndefined();
  });

  test("throttling and server errors can be retried; sign-in and access errors cannot", async () => {
    const errorFor = async (failure: Error): Promise<LlmError> => {
      const attempt = new BedrockClient(fakeBedrock([failure]).converse).complete(request);
      return attempt.then(() => { throw new Error("should have failed"); }, (error) => error);
    };

    expect((await errorFor(awsError("ThrottlingException", "Too many requests", 429))).retryable).toBe(true);
    expect((await errorFor(awsError("InternalServerException", "oops", 500))).retryable).toBe(true);
    expect((await errorFor(awsError("TypeError", "fetch failed"))).retryable).toBe(true); // no answer at all

    const denied = await errorFor(awsError("AccessDeniedException", "You don't have access to the model.", 403));
    expect(denied.retryable).toBe(false);
    expect(denied.message).toContain("Bedrock request for global.anthropic.claude-opus-5-6 failed (AccessDeniedException)");
    expect(denied.message).toContain("enabled for your AWS account");

    const signedOut = await errorFor(awsError("CredentialsProviderError", "Could not load credentials from any providers"));
    expect(signedOut.retryable).toBe(false);
    expect(signedOut.message).toContain("AWS sign-in settings");

    expect((await errorFor(awsError("ValidationException", "The provided model identifier is invalid.", 400))).retryable).toBe(false);
  });

  test("an answer without text is an error; when the output tokens ran out, asking again does not help", async () => {
    const empty = (stopReason: string) => ({ ...success, stopReason, output: { message: { role: "assistant", content: [] } } }) as ConverseCommandOutput;
    const errorFor = (output: ConverseCommandOutput): Promise<LlmError> =>
      new BedrockClient(fakeBedrock([output]).converse).complete(request).then(() => { throw new Error("should have failed"); }, (error) => error);

    expect((await errorFor(empty("max_tokens"))).retryable).toBe(false);
    expect((await errorFor(empty("end_turn"))).retryable).toBe(true);
    expect((await errorFor(empty("max_tokens"))).message).toContain("stop reason: max_tokens");
  });
});
