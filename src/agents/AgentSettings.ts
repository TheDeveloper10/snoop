import type { ReasoningEffort } from "../llm/LlmClient";

/** Which model an agent uses and how hard it thinks. Comes from .env. */
export interface AgentSettings {
  model: string;
  effort: ReasoningEffort;
  /** null = the model's default. */
  temperature: number | null;
}
