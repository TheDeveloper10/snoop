import { describe, expect, test } from "bun:test";
import { AnalyzerAgent } from "../src/agents/AnalyzerAgent";
import { CriticAgent } from "../src/agents/CriticAgent";
import { VerifierAgent } from "../src/agents/VerifierAgent";
import { EntrypointCatalog } from "../src/discovery/EntrypointCatalog";
import type { EntrypointCandidate } from "../src/domain/Entrypoint";
import { EntrypointContext } from "../src/domain/EntrypointContext";
import type { MergedFinding } from "../src/domain/Finding";
import { CollectedContexts, ContextCollectionPhase } from "../src/phases/ContextCollectionPhase";
import { EntrypointDiscoveryPhase } from "../src/phases/EntrypointDiscoveryPhase";
import { LanguageDetectionPhase } from "../src/phases/LanguageDetectionPhase";
import { VerifierPhase } from "../src/phases/VerifierPhase";
import { AgentPool } from "../src/pipeline/AgentPool";
import { RunContext } from "../src/pipeline/RunContext";
import { RunEventBus } from "../src/progress/RunEventBus";
import { codebaseOf } from "./support/codebase";
import { FakeLlmClient, userPromptOf } from "./support/FakeLlmClient";
import { findingWith } from "./support/findings";

const settings = { models: ["test/model"], effort: "low" as const, temperature: null };

const codebase = codebaseOf({
  "src/db/orderRepository.ts": "export function deleteOrder(id: string) {}",
  "src/routes/orders.ts": "router.delete('/orders/:id', requireAdmin, (request) => deleteOrder(request.params.id));",
});
const entrypoint = (kind: EntrypointCandidate["kind"], name: string, file: string): EntrypointCandidate => ({
  kind, name, file, line: 1, symbol: null, registration: null, details: null, source: "rules",
});
// Sorted by file: EP-001 is the repository, EP-002 the route.
const catalog = EntrypointCatalog.build(
  [entrypoint("http", "DELETE /orders/:id", "src/routes/orders.ts"), entrypoint("database", "orderRepository (database layer)", "src/db/orderRepository.ts")],
  codebase,
);
const [repository, route] = catalog.entrypoints;

function contextOf(entrypointId: string, paths: string[]): EntrypointContext {
  const context = new EntrypointContext(catalog.byId(entrypointId)!);
  paths.forEach((path, depth) => context.add({ file: codebase.fileAt(path)!, depth, reason: "", addedBy: "rules" }));
  return context;
}

const missingOwnerCheck: MergedFinding = {
  identity: "src/db/orderrepository/-/deleteorder/missing-authorization",
  finding: findingWith({ group: "missing-authorization", location: { file: "src/db/orderRepository.ts", className: null, method: "deleteOrder", startLine: 1, endLine: 1 } }),
  entrypointIds: [],
  candidateIds: [],
};

/** Runs the verifier phase for one finding and returns the prompt the verifier got. */
async function verifierPromptFor(entrypointIds: string[], contexts: EntrypointContext[]): Promise<string> {
  const llm = new FakeLlmClient({
    verifier: () => ({
      verdict: "rejected", confidence: "high", reason: "The route requires an admin.",
      title: "t", severity: 5, description: "d", exploitation: "e", recommendation: "r",
    }),
  });
  const events = new RunEventBus();
  const run = new RunContext("test-run", events, new AgentPool(1, events));
  run.outputs.provide(LanguageDetectionPhase, codebase);
  run.outputs.provide(EntrypointDiscoveryPhase, catalog);
  run.outputs.provide(ContextCollectionPhase, new CollectedContexts(contexts, []));

  await new VerifierPhase(new VerifierAgent(settings, llm)).run({ findings: [{ ...missingOwnerCheck, entrypointIds }], duplicatesRemoved: 0 }, run);
  return userPromptOf(llm.requests[0]);
}

describe("VerifierPhase", () => {
  const repositoryContext = () => contextOf(repository.id, ["src/db/orderRepository.ts"]);
  const routeContext = () => contextOf(route.id, ["src/routes/orders.ts", "src/db/orderRepository.ts"]);

  test("reads the code of an entrypoint that shows the callers, not of the database layer alone", async () => {
    // The repository reported the flaw first, so it is the first entrypoint of the finding.
    const prompt = await verifierPromptFor([repository.id, route.id], [repositoryContext(), routeContext()]);
    expect(prompt).toContain('<file path="src/routes/orders.ts"');
    expect(prompt).toContain("requireAdmin");
    expect(prompt).toContain('<file path="src/db/orderRepository.ts"');
  });

  test("a finding that only a database layer reported is verified with that layer's code", async () => {
    const prompt = await verifierPromptFor([repository.id], [repositoryContext(), routeContext()]);
    expect(prompt).toContain('<file path="src/db/orderRepository.ts"');
    expect(prompt).not.toContain('<file path="src/routes/orders.ts"');
  });

  test("an entrypoint without a context is passed over", async () => {
    const prompt = await verifierPromptFor([route.id, repository.id], [repositoryContext()]);
    expect(prompt).toContain('<file path="src/db/orderRepository.ts"');
  });
});

describe("the rule about checks in callers", () => {
  const systemPromptOf = async (agentName: string, ask: (llm: FakeLlmClient, run: RunContext) => Promise<unknown>) => {
    const llm = new FakeLlmClient({ [agentName]: () => "no JSON" });
    const events = new RunEventBus();
    await ask(llm, new RunContext("test-run", events, new AgentPool(1, events))).catch(() => {});
    return llm.requests[0].systemPrompt;
  };

  test("is given to the analyzer, the critic and the verifier", async () => {
    const context = contextOf(repository.id, ["src/db/orderRepository.ts"]);
    const prompts = [
      await systemPromptOf("analyzer", (llm, run) => new AnalyzerAgent(settings, llm).run(context, "s", run)),
      await systemPromptOf("critic", (llm, run) => new CriticAgent(settings, llm).run({ context, findings: [] }, "s", run)),
      await systemPromptOf("verifier", (llm, run) =>
        new VerifierAgent(settings, llm).run({ finding: missingOwnerCheck, entrypoints: [repository], files: context.files }, "s", run)),
    ];
    for (const prompt of prompts) {
      expect(prompt).toContain("# Checks that can be in a caller");
      expect(prompt).toContain("when its callers are not in the files, a missing check is not proven");
      expect(prompt).toContain("Do not suppose a hidden check in a router or framework that the code does not name.");
      expect(prompt).toContain("the body of that code is not in the files, the check is unknown. It is not proven to be missing.");
      expect(prompt).toContain("Such a file is a handler whatever kind its entrypoint has; it has no caller.");
    }
    expect(prompts[2]).toContain('you cannot see the code that calls it, answer "rejected"');
    expect(prompts[2]).toContain("a router or framework that the code does not name is not a reason to reject");
    expect(prompts[2]).toContain('you cannot read the body of that code, answer "rejected" and name that code in your reason');
  });
});
