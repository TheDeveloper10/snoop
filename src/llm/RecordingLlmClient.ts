import type { LlmCallRepository } from "../storage/LlmCallRepository";
import { timestamp } from "../storage/SnoopDatabase";
import { LlmError, type LlmClient, type LlmRequest, type LlmResponse } from "./LlmClient";

/** Stores every query to a model and every response (or error) in the database. */
export class RecordingLlmClient implements LlmClient {
  /** How many calls were made so far for one agent and subject. */
  private readonly attempts = new Map<string, number>();

  constructor(
    private readonly inner: LlmClient,
    private readonly calls: LlmCallRepository,
  ) {}

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const startedAt = timestamp();
    const startedAtMs = Date.now();
    const { trace, ...query } = request;
    const call = {
      ...trace,
      attempt: this.nextAttempt(`${trace.runId}|${trace.agent}|${trace.subject}`),
      model: request.model,
      effort: request.effort,
      request: query,
      startedAt,
    };

    try {
      const response = await this.inner.complete(request);
      this.calls.record({
        ...call,
        response: response.raw,
        reasoning: response.reasoning,
        content: response.content,
        error: null,
        promptTokens: response.promptTokens,
        completionTokens: response.completionTokens,
        reasoningTokens: response.reasoningTokens,
        costUsd: response.costUsd,
        durationMs: Date.now() - startedAtMs,
      });
      return response;
    } catch (error) {
      this.calls.record({
        ...call,
        response: error instanceof LlmError ? error.rawResponse : null,
        reasoning: null,
        content: null,
        error: error instanceof Error ? error.message : String(error),
        promptTokens: null,
        completionTokens: null,
        reasoningTokens: null,
        costUsd: null,
        durationMs: Date.now() - startedAtMs,
      });
      throw error;
    }
  }

  private nextAttempt(key: string): number {
    const attempt = (this.attempts.get(key) ?? 0) + 1;
    this.attempts.set(key, attempt);
    return attempt;
  }
}
