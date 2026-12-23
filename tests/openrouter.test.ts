import { describe, expect, test } from "bun:test";
import { LlmError, type LlmRequest } from "../src/llm/LlmClient";
import { OpenRouterClient } from "../src/llm/OpenRouterClient";
import { RetryingLlmClient } from "../src/llm/RetryingLlmClient";

const request: LlmRequest = {
  model: "vendor/model",
  effort: "high",
  temperature: null,
  systemPrompt: "system",
  messages: [{ role: "user", content: "hello" }],
  responseSchema: { name: "answer", schema: { type: "object" } },
  trace: { runId: "r", phaseRunId: null, agent: "analyzer", subject: "EP-001" },
};

interface SentRequest {
  url: string;
  headers: Record<string, string>;
  body: any;
}

/** A fetch that answers from a queue and remembers what was sent. */
function fakeFetch(responses: Array<{ status?: number; body: unknown; headers?: Record<string, string> }>) {
  const sent: SentRequest[] = [];
  const fetch = async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
    const next = responses.shift()!;
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: next.headers });
  };
  return { fetch, sent };
}

const successBody = {
  choices: [{ message: { content: '{"ok":true}', reasoning: "I thought about it." }, finish_reason: "stop" }],
  usage: { prompt_tokens: 120, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 12 }, cost: 0.0042 },
};

describe("OpenRouterClient", () => {
  test("sends a structured-output request and reads answer, thinking and usage", async () => {
    const { fetch, sent } = fakeFetch([{ body: successBody }]);
    const response = await new OpenRouterClient("secret-key", "https://gateway.test/api/v1", fetch).complete(request);

    expect(sent[0].url).toBe("https://gateway.test/api/v1/chat/completions");
    expect(sent[0].headers.Authorization).toBe("Bearer secret-key");
    expect(sent[0].body).toEqual({
      model: "vendor/model",
      messages: [{ role: "system", content: "system" }, { role: "user", content: "hello" }],
      reasoning: { effort: "high" },
      response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: { type: "object" } } },
      provider: { require_parameters: true },
    });
    expect(response).toMatchObject({
      content: '{"ok":true}',
      reasoning: "I thought about it.",
      promptTokens: 120,
      completionTokens: 30,
      reasoningTokens: 12,
      costUsd: 0.0042,
    });
  });

  test("sends a temperature only when one is configured", async () => {
    const { fetch, sent } = fakeFetch([{ body: successBody }]);
    await new OpenRouterClient("k", "https://gateway.test", fetch).complete({ ...request, temperature: 0.2 });
    expect(sent[0].body.temperature).toBe(0.2);
  });

  test("reads thinking from reasoning_details when there is no reasoning string", async () => {
    const body = {
      choices: [{ message: { content: "{}", reasoning_details: [{ type: "reasoning.text", text: "step one" }, { type: "reasoning.summary", summary: "then two" }] } }],
    };
    const { fetch } = fakeFetch([{ body }]);
    const response = await new OpenRouterClient("k", "https://gateway.test", fetch).complete(request);
    expect(response.reasoning).toBe("step one\nthen two");
  });

  test("marks rate limits as retryable and honours Retry-After", async () => {
    const { fetch } = fakeFetch([{ status: 429, body: { error: { code: 429, message: "slow down" } }, headers: { "Retry-After": "7" } }]);
    const error = await new OpenRouterClient("k", "https://gateway.test", fetch).complete(request).catch((caught) => caught);

    expect(error).toBeInstanceOf(LlmError);
    expect(error.retryable).toBe(true);
    expect(error.retryAfterMs).toBe(7000);
    expect(error.message).toContain("HTTP 429");
  });

  test("does not retry when credits ran out or the key is wrong", async () => {
    for (const status of [401, 402]) {
      const { fetch } = fakeFetch([{ status, body: { error: { code: status, message: "no" } } }]);
      const error = await new OpenRouterClient("k", "https://gateway.test", fetch).complete(request).catch((caught) => caught);
      expect(error.retryable).toBe(false);
    }
  });

  test("treats an error inside a 200 response as a failure", async () => {
    const { fetch } = fakeFetch([{ body: { error: { code: 502, message: "provider died" } } }]);
    const error = await new OpenRouterClient("k", "https://gateway.test", fetch).complete(request).catch((caught) => caught);
    expect(error).toBeInstanceOf(LlmError);
    expect(error.message).toContain("provider died");
  });

  test("falls back to prompt-only JSON when no provider supports structured output", async () => {
    const { fetch, sent } = fakeFetch([
      { status: 404, body: { error: { code: 404, message: "No endpoints found that can handle the requested parameters." } } },
      { body: successBody },
      { body: successBody },
    ]);
    const client = new RetryingLlmClient(new OpenRouterClient("k", "https://gateway.test", fetch), 3, async () => {});

    await client.complete(request);
    await client.complete(request);

    expect(sent[0].body.response_format).toBeDefined();
    expect(sent[1].body.response_format).toBeUndefined();
    expect(sent[1].body.provider).toBeUndefined();
    expect(sent[2].body.response_format).toBeUndefined(); // remembered for the model
  });

  test("an empty answer because the model ran out of tokens is final", async () => {
    const { fetch } = fakeFetch([{ body: { choices: [{ message: { content: "" }, finish_reason: "length" }] } }]);
    const error = await new OpenRouterClient("k", "https://gateway.test", fetch).complete(request).catch((caught) => caught);
    expect(error.retryable).toBe(false);
  });
});

describe("RetryingLlmClient", () => {
  test("retries retryable failures and waits as long as the server asked", async () => {
    const waits: number[] = [];
    let calls = 0;
    const flaky = {
      complete: async () => {
        if (++calls < 3) throw new LlmError("busy", true, calls === 1 ? 1500 : null);
        return { content: "{}", reasoning: null, promptTokens: 1, completionTokens: 1, reasoningTokens: 0, costUsd: 0, raw: {} };
      },
    };
    const client = new RetryingLlmClient(flaky, 4, async (milliseconds) => void waits.push(milliseconds));

    await client.complete(request);
    expect(calls).toBe(3);
    expect(waits[0]).toBe(1500);
    expect(waits[1]).toBeGreaterThanOrEqual(3000); // second backoff step: about 4s
  });

  test("gives up at once on a failure that cannot pass", async () => {
    let calls = 0;
    const broken = { complete: async () => { calls++; throw new LlmError("bad key", false); } };
    const attempt = new RetryingLlmClient(broken, 4, async () => {}).complete(request);

    expect(attempt).rejects.toThrow("bad key");
    await attempt.catch(() => {});
    expect(calls).toBe(1);
  });
});
