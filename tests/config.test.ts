import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AppConfigLoader, ConfigError, describeForStorage } from "../src/config/AppConfig";

const applicationRoot = mkdtempSync(join(tmpdir(), "snoop-config-"));
afterAll(() => rmSync(applicationRoot, { recursive: true, force: true }));

function loadWith(envFile: string, environment: Record<string, string> = {}) {
  writeFileSync(join(applicationRoot, ".env"), envFile);
  return new AppConfigLoader(applicationRoot).load(environment);
}

const completeEnvFile = `
# a comment
OPENROUTER_API_KEY=sk-from-file
SCOUT_MODEL=vendor/scout
SCOUT_EFFORT=low
ANALYZER_MODEL = vendor/analyzer
ANALYZER_EFFORT=xhigh
ANALYZER_TEMPERATURE=0.2
CRITIC_MODEL="vendor/critic"
VERIFIER_MODEL=vendor/verifier
VERIFIER_EFFORT=high
SQLITE_PATH=./data/test.sqlite
MAX_CONCURRENT_AGENTS=3
`;

describe("AppConfigLoader", () => {
  test("reads models, efforts, limits and the SQLite path from .env", () => {
    const config = loadWith(completeEnvFile);

    expect(config.openRouterApiKey).toBe("sk-from-file");
    expect(config.agents.analyzer).toEqual({ model: "vendor/analyzer", effort: "xhigh", temperature: 0.2 });
    expect(config.agents.critic).toEqual({ model: "vendor/critic", effort: "medium", temperature: null });
    expect(config.sqlitePath).toBe(resolve(applicationRoot, "data/test.sqlite"));
    expect(config.maxConcurrentAgents).toBe(3);
    expect(config.maxContextTokens).toBe(150_000);
    expect(config.openRouterBaseUrl).toBe("https://openrouter.ai/api/v1");
  });

  test("a real environment variable wins over the file", () => {
    const config = loadWith(completeEnvFile, { ANALYZER_MODEL: "vendor/other", OPENROUTER_API_KEY: "" });
    expect(config.agents.analyzer.model).toBe("vendor/other");
    expect(config.openRouterApiKey).toBe("sk-from-file"); // an empty variable does not hide the file's value
  });

  test("explains what is missing or wrong", () => {
    expect(() => loadWith(completeEnvFile.replace("OPENROUTER_API_KEY=sk-from-file", "OPENROUTER_API_KEY="))).toThrow(ConfigError);
    expect(() => loadWith(completeEnvFile.replace("SCOUT_EFFORT=low", "SCOUT_EFFORT=extreme"))).toThrow("SCOUT_EFFORT must be one of");
    expect(() => loadWith(completeEnvFile.replace("MAX_CONCURRENT_AGENTS=3", "MAX_CONCURRENT_AGENTS=0"))).toThrow("whole number above 0");
  });

  test("the stored description of a config never holds the API key", () => {
    expect(JSON.stringify(describeForStorage(loadWith(completeEnvFile)))).not.toContain("sk-from-file");
  });
});
