export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** The JSON Schema the answer must follow. */
export interface ResponseSchema {
  name: string;
  schema: object;
}

/** Who is asking and why. Only used to label the call in the database. */
export interface CallTrace {
  runId: string;
  phaseRunId: number | null;
  agent: string;
  subject: string;
}

export interface LlmRequest {
  /** The model's name as the provider knows it. */
  model: string;
  effort: ReasoningEffort;
  /** null = let the model use its default. Some models reject a temperature. */
  temperature: number | null;
  systemPrompt: string;
  messages: ChatMessage[];
  responseSchema: ResponseSchema;
  trace: CallTrace;
}

export interface LlmResponse {
  /** The model's answer. */
  content: string;
  /** The model's thinking, when the model returns it. */
  reasoning: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  reasoningTokens: number | null;
  costUsd: number | null;
  /** The response body exactly as received. */
  raw: unknown;
}

/**
 * The only door to a language model.
 * OpenRouterClient and BedrockClient are the real ones (LLM_PROVIDER chooses);
 * decorators add retries and recording; tests use a fake.
 */
export interface LlmClient {
  complete(request: LlmRequest): Promise<LlmResponse>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    /** True when the same request may succeed later (rate limit, overloaded provider, network). */
    readonly retryable: boolean,
    /** How long the server asked us to wait, when it said so. */
    readonly retryAfterMs: number | null = null,
    readonly rawResponse: unknown = null,
  ) {
    super(message);
    this.name = "LlmError";
  }
}
