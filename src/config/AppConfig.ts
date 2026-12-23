import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import type { AgentSettings } from "../agents/AgentSettings";
import { REASONING_EFFORTS, type ReasoningEffort } from "../llm/LlmClient";

/** OpenRouter, or any gateway that speaks the same API. */
export interface OpenRouterConfig {
  name: "openrouter";
  apiKey: string;
  baseUrl: string;
}

/** How snoop signs in to AWS. */
export type BedrockCredentials =
  /** A Bedrock API key (AWS_BEARER_TOKEN_BEDROCK). */
  | { kind: "api-key"; apiKey: string }
  /** An IAM access key (AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY). */
  | { kind: "access-key"; accessKeyId: string; secretAccessKey: string; sessionToken: string | null }
  /** Whatever the AWS SDK finds on this machine: a profile, SSO, an instance role. */
  | { kind: "aws-default"; profile: string | null };

export interface BedrockConfig {
  name: "bedrock";
  region: string;
  credentials: BedrockCredentials;
}

export const LLM_PROVIDERS = ["openrouter", "bedrock"] as const;
export type LlmProviderConfig = OpenRouterConfig | BedrockConfig;

export interface AppConfig {
  /** Where the models are called. */
  llm: LlmProviderConfig;
  agents: {
    scout: AgentSettings;
    analyzer: AgentSettings;
    critic: AgentSettings;
    verifier: AgentSettings;
  };
  /** Absolute path of the SQLite file. */
  sqlitePath: string;
  maxConcurrentAgents: number;
  maxContextTokens: number;
  maxContextDepth: number;
  scoutBatchTokens: number;
}

export class ConfigError extends Error {}

/** The folder that holds package.json and .env (next to the executable for a compiled build). */
function findApplicationRoot(): string {
  const sourceRoot = resolve(import.meta.dir, "../..");
  return existsSync(resolve(sourceRoot, "package.json")) ? sourceRoot : dirname(process.execPath);
}

/**
 * Reads the configuration from environment variables and from the `.env` file in the
 * application folder. A real environment variable wins over the file.
 */
export class AppConfigLoader {
  constructor(private readonly applicationRoot = findApplicationRoot()) {}

  load(environment: Record<string, string | undefined> = process.env): AppConfig {
    const values = { ...this.readEnvFile(), ...this.withoutEmptyValues(environment) };
    const text = (name: string, fallback?: string): string => {
      const value = values[name]?.trim() || fallback;
      if (value === undefined) throw new ConfigError(`${name} is not set. Add it to ${this.envFilePath}.`);
      return value;
    };
    const positiveInteger = (name: string, fallback: number): number => {
      const value = Number(values[name] ?? fallback);
      if (!Number.isInteger(value) || value <= 0) throw new ConfigError(`${name} must be a whole number above 0.`);
      return value;
    };
    const optionalText = (name: string): string | null => values[name]?.trim() || null;
    const agent = (prefix: string): AgentSettings => {
      const effort = text(`${prefix}_EFFORT`, "medium") as ReasoningEffort;
      if (!REASONING_EFFORTS.includes(effort)) {
        throw new ConfigError(`${prefix}_EFFORT must be one of: ${REASONING_EFFORTS.join(", ")}.`);
      }
      // "model-a, model-b" = several models; every call of the agent uses a random one of them.
      const models = text(`${prefix}_MODEL`).split(",").map((model) => model.trim()).filter(Boolean);
      if (models.length === 0) throw new ConfigError(`${prefix}_MODEL names no model.`);
      const temperature = optionalText(`${prefix}_TEMPERATURE`);
      return { models, effort, temperature: temperature ? Number(temperature) : null };
    };
    const openRouter = (): OpenRouterConfig => ({
      name: "openrouter",
      apiKey: text("OPENROUTER_API_KEY"),
      baseUrl: text("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
    });
    const bedrockCredentials = (): BedrockCredentials => {
      const apiKey = optionalText("AWS_BEARER_TOKEN_BEDROCK");
      if (apiKey) return { kind: "api-key", apiKey };

      const accessKeyId = optionalText("AWS_ACCESS_KEY_ID");
      if (accessKeyId) {
        return { kind: "access-key", accessKeyId, secretAccessKey: text("AWS_SECRET_ACCESS_KEY"), sessionToken: optionalText("AWS_SESSION_TOKEN") };
      }
      return { kind: "aws-default", profile: optionalText("AWS_PROFILE") };
    };
    const bedrock = (): BedrockConfig => ({
      name: "bedrock",
      region: text("AWS_REGION", optionalText("AWS_DEFAULT_REGION") ?? undefined),
      credentials: bedrockCredentials(),
    });

    const provider = text("LLM_PROVIDER", "openrouter").toLowerCase();
    if (provider !== "openrouter" && provider !== "bedrock") {
      throw new ConfigError(`LLM_PROVIDER must be one of: ${LLM_PROVIDERS.join(", ")}.`);
    }

    const sqlitePath = text("SQLITE_PATH", "./data/snoop.sqlite");
    return {
      llm: provider === "bedrock" ? bedrock() : openRouter(),
      agents: { scout: agent("SCOUT"), analyzer: agent("ANALYZER"), critic: agent("CRITIC"), verifier: agent("VERIFIER") },
      sqlitePath: isAbsolute(sqlitePath) ? sqlitePath : resolve(this.applicationRoot, sqlitePath),
      maxConcurrentAgents: positiveInteger("MAX_CONCURRENT_AGENTS", 8),
      maxContextTokens: positiveInteger("MAX_CONTEXT_TOKENS", 150_000),
      maxContextDepth: positiveInteger("MAX_CONTEXT_DEPTH", 6),
      scoutBatchTokens: positiveInteger("SCOUT_BATCH_TOKENS", 40_000),
    };
  }

  private get envFilePath(): string {
    return resolve(this.applicationRoot, ".env");
  }

  private readEnvFile(): Record<string, string> {
    if (!existsSync(this.envFilePath)) return {};
    const values: Record<string, string> = {};
    for (const line of readFileSync(this.envFilePath, "utf8").split(/\r?\n/)) {
      const assignment = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (assignment) values[assignment[1]] = assignment[2].replace(/^(["'])(.*)\1$/, "$2");
    }
    return values;
  }

  private withoutEmptyValues(environment: Record<string, string | undefined>): Record<string, string> {
    return Object.fromEntries(Object.entries(environment).filter(([, value]) => value)) as Record<string, string>;
  }
}

/** The configuration as it is stored with a run: everything except the secrets. */
export function describeForStorage(config: AppConfig): object {
  const { llm } = config;
  const provider =
    llm.name === "openrouter"
      ? { name: llm.name, baseUrl: llm.baseUrl }
      : { name: llm.name, region: llm.region, signIn: llm.credentials.kind };
  return { ...config, llm: provider };
}
