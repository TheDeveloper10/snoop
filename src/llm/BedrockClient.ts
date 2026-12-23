import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ContentBlock,
  type ConverseCommandInput,
  type ConverseCommandOutput,
} from "@aws-sdk/client-bedrock-runtime";
import type { BedrockConfig, BedrockCredentials } from "../config/AppConfig";
import { LlmError, type LlmClient, type LlmRequest, type LlmResponse, type ReasoningEffort } from "./LlmClient";

const REQUEST_TIMEOUT_MS = 15 * 60 * 1000;

/** Errors that may pass when the same request is sent again. */
const RETRYABLE_ERRORS = new Set([
  "ThrottlingException", "ModelTimeoutException", "ModelNotReadyException", "ModelErrorException",
  "ServiceUnavailableException", "InternalServerException", "TimeoutError",
]);
const SIGN_IN_ERRORS = new Set(["CredentialsProviderError", "ExpiredTokenException", "UnrecognizedClientException"]);

/** What Bedrock says when a model does not take one of the optional request settings. */
const EFFORT_COMPLAINT = /effort/i;
const STRUCTURED_OUTPUT_COMPLAINT = /outputConfig|textFormat|json.?schema|structured output/i;

/** Bedrock knows these effort levels. "none" and "minimal" have no counterpart: the model's default is used. */
const BEDROCK_EFFORTS: Partial<Record<ReasoningEffort, string>> = {
  low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max",
};

/** Sends one Converse request. The real one calls AWS; tests pass their own. */
export type Converse = (input: ConverseCommandInput) => Promise<ConverseCommandOutput>;

/**
 * Sends one request to a model on Amazon Bedrock, through the Converse API
 * (the same request shape for every model Bedrock offers).
 *
 * The model names in .env must be Bedrock model ids or inference profile ids,
 * for example `global.anthropic.claude-opus-5-6`.
 *
 * The answer is requested as structured output, with the configured reasoning effort.
 * When a model rejects one of the two, the client stops sending it for that model;
 * the agent validates the answer in every case.
 */
export class BedrockClient implements LlmClient {
  private readonly modelsWithoutStructuredOutput = new Set<string>();
  private readonly modelsWithoutEffort = new Set<string>();

  constructor(private readonly converse: Converse) {}

  /** Creates a client that talks to AWS with the configured region and sign-in. */
  static connect(config: BedrockConfig): BedrockClient {
    const aws = new BedrockRuntimeClient({
      region: config.region,
      maxAttempts: 1, // retries are done (and recorded) by RetryingLlmClient
      requestHandler: { requestTimeout: REQUEST_TIMEOUT_MS },
      ...signInOptions(config.credentials),
    });
    return new BedrockClient((input) => aws.send(new ConverseCommand(input)));
  }

  async complete(request: LlmRequest): Promise<LlmResponse> {
    const sent = {
      structuredOutput: !this.modelsWithoutStructuredOutput.has(request.model),
      effort: this.modelsWithoutEffort.has(request.model) ? undefined : BEDROCK_EFFORTS[request.effort],
    };

    let output: ConverseCommandOutput;
    try {
      output = await this.converse(this.buildInput(request, sent));
    } catch (error) {
      throw this.toError(request, error, sent);
    }
    return this.toResponse(output);
  }

  private buildInput(request: LlmRequest, sent: { structuredOutput: boolean; effort: string | undefined }): ConverseCommandInput {
    const { name, schema } = request.responseSchema;
    const textFormat = { type: "json_schema" as const, structure: { jsonSchema: { name, schema: JSON.stringify(schema) } } };

    return {
      modelId: request.model,
      system: [{ text: request.systemPrompt }],
      messages: request.messages.map((message) => ({ role: message.role, content: [{ text: message.content }] })),
      ...(request.temperature !== null && { inferenceConfig: { temperature: request.temperature } }),
      ...((sent.structuredOutput || sent.effort) && {
        outputConfig: {
          ...(sent.structuredOutput && { textFormat }),
          ...(sent.effort && { effort: sent.effort }),
        },
      }),
    };
  }

  private toError(request: LlmRequest, error: unknown, sent: { structuredOutput: boolean; effort: string | undefined }): LlmError {
    const { name = "Error", message = String(error), $metadata } = error as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
    const status = $metadata?.httpStatusCode;
    const description = `Bedrock request for ${request.model} failed (${name}): ${message}`;

    if (name === "ValidationException" && sent.effort && EFFORT_COMPLAINT.test(message)) {
      this.modelsWithoutEffort.add(request.model);
      return new LlmError(`${description} - retrying without a reasoning effort`, true, 0);
    }
    if (name === "ValidationException" && sent.structuredOutput && STRUCTURED_OUTPUT_COMPLAINT.test(message)) {
      this.modelsWithoutStructuredOutput.add(request.model);
      return new LlmError(`${description} - retrying without structured output`, true, 0);
    }
    if (SIGN_IN_ERRORS.has(name)) {
      return new LlmError(`${description} Check the AWS sign-in settings in .env (or sign in again, e.g. "aws sso login").`, false);
    }
    if (name === "AccessDeniedException") {
      return new LlmError(`${description} Check the AWS sign-in settings in .env, and that this model is enabled for your AWS account in this region.`, false);
    }

    // No HTTP status means the request never got an answer (network, DNS, timeout).
    const retryable = RETRYABLE_ERRORS.has(name) || status === undefined || status === 429 || status >= 500;
    return new LlmError(description, retryable);
  }

  private toResponse(output: ConverseCommandOutput): LlmResponse {
    const blocks = output.output?.message?.content ?? [];
    const content = blocks.map((block) => block.text ?? "").join("");
    if (!content.trim()) {
      // "max_tokens" means the model used all its output tokens for thinking; asking again will not help.
      const retryable = output.stopReason !== "max_tokens" && output.stopReason !== "model_context_window_exceeded";
      throw new LlmError(`The model returned no answer (stop reason: ${output.stopReason ?? "unknown"}).`, retryable, null, output);
    }

    return {
      content,
      reasoning: this.reasoningOf(blocks),
      promptTokens: output.usage?.inputTokens ?? null,
      completionTokens: output.usage?.outputTokens ?? null,
      reasoningTokens: null, // Bedrock counts thinking as output tokens and does not report it separately
      costUsd: null, // Bedrock does not report the price of a request
      raw: output,
    };
  }

  private reasoningOf(blocks: ContentBlock[]): string | null {
    const pieces = blocks.map((block) => block.reasoningContent?.reasoningText?.text ?? "").filter(Boolean);
    return pieces.length > 0 ? pieces.join("\n") : null;
  }
}

/** The part of the AWS client settings that says who is calling. */
function signInOptions(credentials: BedrockCredentials): object {
  switch (credentials.kind) {
    case "api-key":
      return { token: { token: credentials.apiKey }, authSchemePreference: ["httpBearerAuth"] };
    case "access-key":
      return {
        credentials: {
          accessKeyId: credentials.accessKeyId,
          secretAccessKey: credentials.secretAccessKey,
          ...(credentials.sessionToken && { sessionToken: credentials.sessionToken }),
        },
      };
    case "aws-default":
      // The AWS SDK looks in its usual places: environment, shared config files, SSO, instance role.
      return credentials.profile ? { profile: credentials.profile } : {};
  }
}
