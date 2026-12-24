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

  /** Two reports of one flaw in OrderHandler.Export, as two agents would file them. */
  const report = (id: string, finding: NonNullable<Parameters<typeof findingWith>[0]>): CandidateFinding => ({
    id,
    entrypointId: id.split("/")[0],
    finding: findingWith({
      ...finding,
      location: { file: "go-orders/internal/api/order_handler.go", className: "OrderHandler", method: "Export", ...finding.location },
    }),
  });

  test("related groups at mostly the same lines are one flaw", async () => {
    const merged = await runMerger([
      report("EP-001/F1", { group: "missing-authorization", severity: 6, title: "No role check", location: { startLine: 40, endLine: 44 } }),
      report("EP-002/F1", { group: "missing-authentication", severity: 8, title: "No login check", location: { startLine: 40, endLine: 49 } }),
    ]);

    expect(merged.duplicatesRemoved).toBe(1);
    expect(merged.findings).toHaveLength(1);
    expect(merged.findings[0].finding.title).toBe("No login check");
    expect(merged.findings[0].identity).toEndWith("/orderhandler/export/missing-authentication");
    expect(merged.findings[0].entrypointIds).toEqual(["EP-002", "EP-001"]);
    expect(merged.findings[0].candidateIds).toEqual(["EP-002/F1", "EP-001/F1"]);
  });

  test("related groups that share only a few lines are two flaws", async () => {
    const merged = await runMerger([
      report("EP-001/F1", { group: "logic-error", title: "Wrong interval", location: { startLine: 60, endLine: 60 } }),
      report("EP-002/F1", { group: "data-integrity", title: "Row deleted before the check", location: { startLine: 27, endLine: 67 } }),
    ]);
    expect(merged.findings.map((finding) => finding.finding.title).sort()).toEqual(["Row deleted before the check", "Wrong interval"]);
  });

  test("unrelated groups stay two flaws, also at exactly the same lines", async () => {
    const merged = await runMerger([
      report("EP-001/F1", { group: "missing-authorization", title: "No owner check", location: { startLine: 40, endLine: 49 } }),
      report("EP-001/F2", { group: "input-validation", title: "Empty update builds invalid SQL", location: { startLine: 40, endLine: 49 } }),
    ]);
    expect(merged.duplicatesRemoved).toBe(0);
    expect(merged.findings).toHaveLength(2);
  });

  test("the same group at overlapping lines is one flaw, whatever function name the model wrote", async () => {
    const merged = await runMerger([
      report("EP-001/F1", { location: { startLine: 52, endLine: 52 } }),
      report("EP-002/F1", { location: { method: null, className: null, startLine: 50, endLine: 58 } }),
      report("EP-003/F1", { title: "Another query, further down", location: { method: "List", startLine: 90, endLine: 92 } }),
    ]);
    expect(merged.findings.map((finding) => finding.candidateIds)).toContainEqual(["EP-002/F1", "EP-001/F1"]);
    expect(merged.findings).toHaveLength(2);
  });

  test("reports without line numbers are only merged by identifier", async () => {
    const merged = await runMerger([
      report("EP-001/F1", { group: "missing-authorization", location: { startLine: null, endLine: null } }),
      report("EP-002/F1", { group: "missing-authentication", location: { startLine: null, endLine: null } }),
    ]);
    expect(merged.findings).toHaveLength(2);
  });

  test("the result does not depend on the order in which reports arrive", async () => {
    const reports = [
      report("EP-001/F1", { group: "missing-authorization", severity: 6, location: { startLine: 40, endLine: 44 } }),
      report("EP-002/F1", { group: "missing-authentication", severity: 8, location: { startLine: 40, endLine: 49 } }),
      report("EP-003/F1", { group: "privilege-escalation", severity: 7, location: { startLine: 41, endLine: 46 } }),
      report("EP-004/F1", { group: "input-validation", severity: 3, location: { startLine: 40, endLine: 49 } }),
    ];
    const forwards = await runMerger(reports);
    const backwards = await runMerger([...reports].reverse());

    expect(forwards.findings.map((finding) => finding.identity)).toEqual(backwards.findings.map((finding) => finding.identity));
    expect(forwards.findings.map((finding) => finding.candidateIds)).toEqual([["EP-002/F1", "EP-003/F1", "EP-001/F1"], ["EP-004/F1"]]);
  });
});
