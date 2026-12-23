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

    expect(config.llm).toEqual({ name: "openrouter", apiKey: "sk-from-file", baseUrl: "https://openrouter.ai/api/v1" });
    expect(config.agents.analyzer).toEqual({ models: ["vendor/analyzer"], effort: "xhigh", temperature: 0.2 });
    expect(config.agents.critic).toEqual({ models: ["vendor/critic"], effort: "medium", temperature: null });
    expect(config.sqlitePath).toBe(resolve(applicationRoot, "data/test.sqlite"));
    expect(config.maxConcurrentAgents).toBe(3);
    expect(config.maxContextTokens).toBe(150_000);
  });

  test("a real environment variable wins over the file", () => {
    const config = loadWith(completeEnvFile, { ANALYZER_MODEL: "vendor/other", OPENROUTER_API_KEY: "" });
    expect(config.agents.analyzer.models).toEqual(["vendor/other"]);
    expect(config.llm).toMatchObject({ apiKey: "sk-from-file" }); // an empty variable does not hide the file's value
  });

  test("a comma separated list gives an agent several models", () => {
    const config = loadWith(completeEnvFile.replace("SCOUT_MODEL=vendor/scout", "SCOUT_MODEL=vendor/a, vendor/b ,vendor/c,"));
    expect(config.agents.scout.models).toEqual(["vendor/a", "vendor/b", "vendor/c"]);
    expect(() => loadWith(completeEnvFile.replace("SCOUT_MODEL=vendor/scout", "SCOUT_MODEL=,"))).toThrow("SCOUT_MODEL names no model");
  });

  test("LLM_PROVIDER=bedrock needs a region and no OpenRouter key", () => {
    const bedrockEnvFile = completeEnvFile.replace("OPENROUTER_API_KEY=sk-from-file", "LLM_PROVIDER=bedrock\nAWS_REGION=eu-west-1");

    expect(loadWith(bedrockEnvFile).llm).toEqual({ name: "bedrock", region: "eu-west-1", credentials: { kind: "aws-default", profile: null } });
    expect(loadWith(bedrockEnvFile + "AWS_PROFILE=work\n").llm).toMatchObject({ credentials: { kind: "aws-default", profile: "work" } });
    expect(loadWith(bedrockEnvFile + "AWS_ACCESS_KEY_ID=AKIA-TEST\nAWS_SECRET_ACCESS_KEY=aws-secret\n").llm).toMatchObject({
      credentials: { kind: "access-key", accessKeyId: "AKIA-TEST", secretAccessKey: "aws-secret", sessionToken: null },
    });
    // A Bedrock API key wins over an access key.
    expect(loadWith(bedrockEnvFile + "AWS_ACCESS_KEY_ID=AKIA-TEST\nAWS_SECRET_ACCESS_KEY=aws-secret\nAWS_BEARER_TOKEN_BEDROCK=bedrock-key\n").llm).toMatchObject({
      credentials: { kind: "api-key", apiKey: "bedrock-key" },
    });

    expect(() => loadWith(bedrockEnvFile.replace("AWS_REGION=eu-west-1", ""))).toThrow("AWS_REGION is not set");
    expect(() => loadWith(bedrockEnvFile.replace("LLM_PROVIDER=bedrock", "LLM_PROVIDER=azure"))).toThrow("LLM_PROVIDER must be one of: openrouter, bedrock");
  });

  test("explains what is missing or wrong", () => {
    expect(() => loadWith(completeEnvFile.replace("OPENROUTER_API_KEY=sk-from-file", "OPENROUTER_API_KEY="))).toThrow(ConfigError);
    expect(() => loadWith(completeEnvFile.replace("SCOUT_EFFORT=low", "SCOUT_EFFORT=extreme"))).toThrow("SCOUT_EFFORT must be one of");
    expect(() => loadWith(completeEnvFile.replace("MAX_CONCURRENT_AGENTS=3", "MAX_CONCURRENT_AGENTS=0"))).toThrow("whole number above 0");
  });

  test("the stored description of a config never holds a secret", () => {
    const openRouter = JSON.stringify(describeForStorage(loadWith(completeEnvFile)));
    expect(openRouter).not.toContain("sk-from-file");
    expect(openRouter).toContain('"llm":{"name":"openrouter","baseUrl":"https://openrouter.ai/api/v1"}');

    const awsSettings = "LLM_PROVIDER=bedrock\nAWS_REGION=eu-west-1\nAWS_ACCESS_KEY_ID=AKIA-TEST\nAWS_SECRET_ACCESS_KEY=aws-secret\nAWS_SESSION_TOKEN=aws-session\n";
    const bedrock = JSON.stringify(describeForStorage(loadWith(completeEnvFile + awsSettings)));
    for (const secret of ["AKIA-TEST", "aws-secret", "aws-session"]) expect(bedrock).not.toContain(secret);
    expect(bedrock).toContain('"llm":{"name":"bedrock","region":"eu-west-1","signIn":"access-key"}');
  });
});
