import type { LlmClient, LlmRequest, LlmResponse } from "../../src/llm/LlmClient";

type Responder = (request: LlmRequest) => unknown;

/**
 * A model that answers from a script: one responder per agent name.
 * A responder returns the answer object (it is sent back as JSON) or a raw string,
 * or a promise of one of them when the answer should take time.
 */
export class FakeLlmClient implements LlmClient {
  readonly requests: LlmRequest[] = [];

  constructor(private readonly responders: Record<string, Responder>) {}

  async complete(request: LlmRequest): Promise<LlmResponse> {
    this.requests.push(request);
    const responder = this.responders[request.trace.agent];
    if (!responder) throw new Error(`FakeLlmClient has no responder for agent "${request.trace.agent}"`);

    const answer = await responder(request);
    return {
      content: typeof answer === "string" ? answer : JSON.stringify(answer),
      reasoning: `thinking about ${request.trace.subject}`,
      promptTokens: 100,
      completionTokens: 20,
      reasoningTokens: 5,
      costUsd: 0.001,
      raw: { fake: true },
    };
  }

  requestsOf(agent: string): LlmRequest[] {
    return this.requests.filter((request) => request.trace.agent === agent);
  }
}

/** The text of the first user message of a request. */
export function userPromptOf(request: LlmRequest): string {
  return request.messages[0].content;
}
