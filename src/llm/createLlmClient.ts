import type { LlmProviderConfig } from "../config/AppConfig";
import { BedrockClient } from "./BedrockClient";
import type { LlmClient } from "./LlmClient";
import { OpenRouterClient } from "./OpenRouterClient";

/** Creates the client for the provider chosen with LLM_PROVIDER. A new provider is added here. */
export function createLlmClient(provider: LlmProviderConfig): LlmClient {
  switch (provider.name) {
    case "openrouter":
      return new OpenRouterClient(provider.apiKey, provider.baseUrl);
    case "bedrock":
      return BedrockClient.connect(provider);
  }
}
