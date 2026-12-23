import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { Agent, AgentAnswerError } from "../src/agents/Agent";
import { AnalyzerAgent } from "../src/agents/AnalyzerAgent";
import { AgentPool } from "../src/pipeline/AgentPool";
import { RunContext } from "../src/pipeline/RunContext";
import type { RunEvent } from "../src/progress/RunEvent";
import { RunEventBus } from "../src/progress/RunEventBus";
import { FakeLlmClient } from "./support/FakeLlmClient";

const answerSchema = z.object({ answer: z.number() });

class EchoAgent extends Agent<string, z.infer<typeof answerSchema>> {
  readonly name = "echo";
  protected readonly answerSchema = answerSchema;
  protected systemPrompt() {
    return "You answer with a number.";
  }
  protected userPrompt(input: string) {
    return input;
  }
}

function newRun(maxConcurrentAgents = 2) {
  const events = new RunEventBus();
  const published: RunEvent[] = [];
  events.subscribe({ handle: (event) => void published.push(event) });
  return { run: new RunContext("test-run", events, new AgentPool(maxConcurrentAgents, events)), published };
}

const settings = { models: ["test/model"], effort: "low" as const, temperature: null };

describe("Agent", () => {
  test("sends the system prompt with the JSON schema and returns the validated answer", async () => {
    const llm = new FakeLlmClient({ echo: () => ({ answer: 42 }) });
    const { run } = newRun();

    expect(await new EchoAgent(settings, llm).run("question", "subject-1", run)).toEqual({ answer: 42 });

    const [request] = llm.requests;
    expect(request.systemPrompt).toStartWith("You answer with a number.");
    expect(request.systemPrompt).toContain('"answer":{"type":"number"}');
    expect(request.responseSchema).toMatchObject({ name: "echo_answer", schema: { type: "object", additionalProperties: false } });
    expect(request.trace).toEqual({ runId: "test-run", phaseRunId: null, agent: "echo", subject: "subject-1" });
  });

  test("accepts JSON wrapped in a code fence", async () => {
    const llm = new FakeLlmClient({ echo: () => 'Here you go:\n```json\n{"answer": 7}\n```' });
    expect(await new EchoAgent(settings, llm).run("question", "s", newRun().run)).toEqual({ answer: 7 });
  });

  test("asks the model to correct an answer that does not fit the schema", async () => {
    const answers = ['{"answer": "seven"}', "not json at all", '{"answer": 7}'];
    const llm = new FakeLlmClient({ echo: () => answers.shift()! });

    expect(await new EchoAgent(settings, llm).run("question", "s", newRun().run)).toEqual({ answer: 7 });
    expect(llm.requests).toHaveLength(3);
    const lastConversation = llm.requests[2].messages.map((message) => message.role);
    expect(lastConversation).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(llm.requests[1].messages[2].content).toContain("does not follow the schema: answer:");
  });

  test("with several models, each call uses a random one and keeps it for its corrections", async () => {
    const threeModels = { ...settings, models: ["vendor/a", "vendor/b", "vendor/c"] };
    const answers = ["not json", '{"answer": 1}', '{"answer": 2}'];
    const llm = new FakeLlmClient({ echo: () => answers.shift()! });
    const picks = [0.99, 0.4]; // the random numbers the two calls get
    const agent = new EchoAgent(threeModels, llm, () => picks.shift()!);

    await agent.run("first question", "s1", newRun().run); // needs one correction
    await agent.run("second question", "s2", newRun().run);

    expect(llm.requests.map((request) => request.model)).toEqual(["vendor/c", "vendor/c", "vendor/b"]);
  });

  test("gives up after the allowed corrections", async () => {
    const llm = new FakeLlmClient({ echo: () => "still not json" });
    const attempt = new EchoAgent(settings, llm).run("question", "s", newRun().run);

    expect(attempt).rejects.toBeInstanceOf(AgentAnswerError);
    await attempt.catch(() => {});
    expect(llm.requests).toHaveLength(3);
  });

  test("never runs more agents at once than the pool allows", async () => {
    let running = 0;
    let mostAtOnce = 0;
    const llm = new FakeLlmClient({ echo: () => ({ answer: 1 }) });
    const original = llm.complete.bind(llm);
    llm.complete = async (request) => {
      mostAtOnce = Math.max(mostAtOnce, ++running);
      await Bun.sleep(5);
      running--;
      return original(request);
    };

    const { run, published } = newRun(3);
    const agent = new EchoAgent(settings, llm);
    await Promise.all(Array.from({ length: 10 }, (_, index) => agent.run("question", `s${index}`, run)));

    expect(mostAtOnce).toBe(3);
    const started = published.filter((event) => event.type === "agent-started");
    expect(started).toHaveLength(10);
    expect(Math.max(...started.map((event) => (event.type === "agent-started" ? event.pool.running : 0)))).toBe(3);
  });

  test("the analyzer's answer schema is valid for strict structured output", () => {
    const llm = new FakeLlmClient({ analyzer: () => ({ findings: [] }) });
    const agent = new AnalyzerAgent(settings, llm) as unknown as { answerJsonSchema(): any };
    const schema = agent.answerJsonSchema();

    // Strict mode: every object lists all its properties as required and forbids others.
    const finding = schema.properties.findings.items;
    for (const objectSchema of [schema, finding, finding.properties.location]) {
      expect(objectSchema.additionalProperties).toBe(false);
      expect([...objectSchema.required].sort()).toEqual(Object.keys(objectSchema.properties).sort());
    }
    expect(schema.$schema).toBeUndefined();
  });
});
