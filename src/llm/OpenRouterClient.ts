import { LlmError, type LlmClient, type LlmRequest, type LlmResponse } from "./LlmClient";

const REQUEST_TIMEOUT_MS = 15 * 60 * 1000;
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const STRUCTURED_OUTPUT_COMPLAINT = /no endpoints found|response_format|json_schema|structured output/i;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Sends one chat completion request to OpenRouter (or any gateway that speaks the same API).
 *
 * The answer is requested as structured output (a JSON Schema the provider enforces).
 * When a model has no provider that supports this, the client falls back to asking for
 * JSON in the prompt only; the agent validates the answer in both cases.
 */
export class OpenRouterClient implements LlmClient {
  private readonly modelsWithoutStructuredOutput = new Set<string>();

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly fetch: Fetch = globalThis.fetch,
  ) {}

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const useStructuredOutput = !this.modelsWithoutStructuredOutput.has(request.model);

    let response: Response;
    let bodyText: string;
    try {
      response = await this.fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(this.buildBody(request, useStructuredOutput)),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      bodyText = await response.text();
    } catch (error) {
      throw new LlmError(`Could not reach the model gateway: ${error instanceof Error ? error.message : error}`, true);
    }

    const body = this.parseBody(bodyText);
    // OpenRouter can report an error inside a 200 response when a provider fails mid-way.
    const failure = body?.error ?? body?.choices?.[0]?.error;
    if (!response.ok || failure) {
      throw this.toError(request, response, failure?.message ?? bodyText.slice(0, 500), body, useStructuredOutput);
    }
    return this.toResponse(body);
  }

  private buildBody(request: LlmRequest, useStructuredOutput: boolean): object {
    return {
      model: request.model,
      messages: [{ role: "system", content: request.systemPrompt }, ...request.messages],
      reasoning: { effort: request.effort },
      ...(request.temperature !== null && { temperature: request.temperature }),
      ...(useStructuredOutput && {
        response_format: {
          type: "json_schema",
          json_schema: { name: request.responseSchema.name, strict: true, schema: request.responseSchema.schema },
        },
        // Only route to providers that really enforce the schema.
        provider: { require_parameters: true },
      }),
    };
  }

  private parseBody(bodyText: string): any {
    try {
      return JSON.parse(bodyText);
    } catch {
      return null;
    }
  }

  private toError(request: LlmRequest, response: Response, message: string, body: unknown, usedStructuredOutput: boolean): LlmError {
    const status = response.ok ? "error in response body" : `HTTP ${response.status}`;
    const hint = response.status === 401 ? " Check OPENROUTER_API_KEY in .env." : "";
    const description = `OpenRouter request for ${request.model} failed (${status}): ${message}${hint}`;

    const structuredOutputUnsupported =
      usedStructuredOutput && [400, 404, 503].includes(response.status) && STRUCTURED_OUTPUT_COMPLAINT.test(message);
    if (structuredOutputUnsupported) {
      this.modelsWithoutStructuredOutput.add(request.model);
      return new LlmError(`${description} - retrying without structured output`, true, 0, body);
    }

    const retryAfterSeconds = Number(response.headers.get("Retry-After"));
    const retryAfterMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : null;
    const retryable = response.ok || RETRYABLE_STATUSES.has(response.status);
    return new LlmError(description, retryable, retryAfterMs, body);
  }

  private toResponse(body: any): LlmResponse {
    const choice = body?.choices?.[0];
    const content = this.textOf(choice?.message?.content);
    if (!content.trim()) {
      // "length" means the model used all its output tokens for thinking; asking again will not help.
      const finishReason = choice?.finish_reason ?? "unknown";
      throw new LlmError(`The model returned no answer (finish reason: ${finishReason}).`, finishReason !== "length", null, body);
    }

    const usage = body.usage ?? {};
    return {
      content,
      reasoning: this.reasoningOf(choice.message),
      promptTokens: usage.prompt_tokens ?? null,
      completionTokens: usage.completion_tokens ?? null,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? null,
      costUsd: typeof usage.cost === "number" ? usage.cost : null,
      raw: body,
    };
  }

  /** Content is normally a string; some providers return a list of text parts. */
  private textOf(content: unknown): string {
    if (typeof content === "string") return content;
    if (Array.isArray(content)) return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("");
    return "";
  }

  private reasoningOf(message: any): string | null {
    if (typeof message.reasoning === "string" && message.reasoning) return message.reasoning;
    if (!Array.isArray(message.reasoning_details)) return null;
    const pieces = message.reasoning_details
      .map((detail: any) => detail.text ?? detail.summary ?? "")
      .filter((piece: unknown) => typeof piece === "string" && piece);
    return pieces.length > 0 ? pieces.join("\n") : null;
  }
}
