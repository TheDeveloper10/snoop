import { describe, expect, test } from "bun:test";
import type { CandidateFinding } from "../src/domain/Finding";
import { FindingIdentifier } from "../src/domain/FindingIdentifier";
import { LanguageDetectionPhase } from "../src/phases/LanguageDetectionPhase";
import { MergerPhase } from "../src/phases/MergerPhase";
import { AgentPool } from "../src/pipeline/AgentPool";
import { RunContext } from "../src/pipeline/RunContext";
import { RunEventBus } from "../src/progress/RunEventBus";
import { languages, loadSampleProject } from "./support/codebase";
import { findingWith } from "./support/findings";

const codebase = loadSampleProject();
const identifier = new FindingIdentifier(languages);

describe("FindingIdentifier", () => {
  test("builds namespace/class/method/group and ignores line numbers", () => {
    const first = identifier.identify(findingWith({ location: { startLine: 20, endLine: 21 } }), codebase);
    const moved = identifier.identify(findingWith({ location: { startLine: 48, endLine: 60 } }), codebase);

    expect(first).toBe("github.com/vulnerable-shop/orders/internal/store/orderstore/findbyownerandstatus/sql-injection");
    expect(moved).toBe(first);
  });

  test("takes the namespace from the file, not from what the model wrote", () => {
    const sloppy = findingWith({ location: { namespace: "the store package" } });
    expect(identifier.identify(sloppy, codebase)).toBe(identifier.identify(findingWith(), codebase));
  });

  test("normalizes how models write class and method names", () => {
    const expected = identifier.identify(findingWith(), codebase);
    const variants = [
      { className: "*OrderStore", method: "FindByOwnerAndStatus(ctx, ownerID, status)" },
      { className: null, method: "OrderStore.FindByOwnerAndStatus" },
      { className: "store.OrderStore", method: "findByOwnerAndStatus" },
    ];
    for (const location of variants) expect(identifier.identify(findingWith({ location }), codebase)).toBe(expected);
  });

  test("different groups or methods are different findings", () => {
    const base = identifier.identify(findingWith(), codebase);
    expect(identifier.identify(findingWith({ group: "error-handling" }), codebase)).not.toBe(base);
    expect(identifier.identify(findingWith({ location: { method: "FindByID" } }), codebase)).not.toBe(base);
  });
});

describe("MergerPhase", () => {
  function runMerger(accepted: CandidateFinding[]) {
    const events = new RunEventBus();
    const run = new RunContext("test-run", events, new AgentPool(1, events));
    run.outputs.provide(LanguageDetectionPhase, codebase);
    return new MergerPhase(identifier).run({ accepted, rejected: [], unreviewedEntrypointIds: [] }, run);
  }

  test("keeps one finding per identifier: the most severe one, and remembers every entrypoint", async () => {
    const merged = await runMerger([
      { id: "EP-002/F1", entrypointId: "EP-002", finding: findingWith({ severity: 6 }) },
      { id: "EP-006/F1", entrypointId: "EP-006", finding: findingWith({ severity: 9, title: "Strongest report" }) },
      { id: "EP-005/F1", entrypointId: "EP-005", finding: findingWith({ group: "command-injection", severity: 10, location: { method: "Export" } }) },
    ]);

    expect(merged.duplicatesRemoved).toBe(1);
    expect(merged.findings.map((finding) => finding.finding.severity)).toEqual([10, 9]);

    const sqlInjection = merged.findings[1];
    expect(sqlInjection.finding.title).toBe("Strongest report");
    expect(sqlInjection.entrypointIds).toEqual(["EP-006", "EP-002"]);
    expect(sqlInjection.candidateIds).toEqual(["EP-006/F1", "EP-002/F1"]);
  });
});
