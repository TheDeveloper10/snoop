import { LlmError, type LlmClient, type LlmRequest, type LlmResponse } from "./LlmClient";

const BASE_DELAY_MS = 2_000;
const MAX_DELAY_MS = 60_000;

/** Tries a request again when it failed for a reason that may pass: rate limits, overloaded providers, network errors. */
export class RetryingLlmClient implements LlmClient {
  constructor(
    private readonly inner: LlmClient,
    private readonly maxAttempts = 4,
    private readonly sleep: (milliseconds: number) => Promise<unknown> = Bun.sleep,
  ) {}

  async complete(request: LlmRequest): Promise<LlmResponse> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.inner.complete(request);
      } catch (error) {
        const canRetry = error instanceof LlmError && error.retryable && attempt < this.maxAttempts;
        if (!canRetry) throw error;
        await this.sleep(error.retryAfterMs ?? this.backoffDelay(attempt));
      }
    }
  }

  /** 2s, 4s, 8s, ... with some randomness so parallel agents do not retry at the same instant. */
  private backoffDelay(attempt: number): number {
    const exponential = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (attempt - 1));
    return exponential * (0.75 + Math.random() * 0.5);
  }
}
