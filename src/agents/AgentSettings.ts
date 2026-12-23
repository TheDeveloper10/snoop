import type { ReasoningEffort } from "../llm/LlmClient";

/** Which models an agent uses and how hard it thinks. Comes from .env. */
export interface AgentSettings {
  /** One or more models. With several, every call of the agent uses one of them, picked at random. */
  models: string[];
  effort: ReasoningEffort;
  /** null = the model's default. */
  temperature: number | null;
}
