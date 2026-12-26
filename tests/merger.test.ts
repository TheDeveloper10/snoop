import { describe, expect, test } from "bun:test";
import type { CandidateFinding } from "../src/domain/Finding";
import { FindingIdentifier } from "../src/domain/FindingIdentifier";
import { FindingTextSimilarity } from "../src/domain/FindingTextSimilarity";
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
  function runMerger(accepted: CandidateFinding[], similarity = new FindingTextSimilarity()) {
    const events = new RunEventBus();
    const run = new RunContext("test-run", events, new AgentPool(1, events));
    run.outputs.provide(LanguageDetectionPhase, codebase);
    return new MergerPhase(identifier, similarity).run({ accepted, rejected: [], unreviewedEntrypointIds: [] }, run);
  }
  /** For this one every two texts are alike by a fixed number. */
  const similarityOf = (value: number) => ({ between: () => value }) as unknown as FindingTextSimilarity;

  test("keeps one finding per identifier: the most severe one, and remembers every entrypoint", async () => {
    const merged = await runMerger([
      { id: "EP-002/F1", entrypointId: "EP-002", finding: findingWith({ severity: 6 }) },
      { id: "EP-006/F1", entrypointId: "EP-006", finding: findingWith({ severity: 9, title: "Strongest report" }) },
      {
        id: "EP-005/F1",
        entrypointId: "EP-005",
        finding: findingWith({
          group: "command-injection",
          severity: 10,
          title: "Command injection in export",
          description: "The format value is passed to a shell command.",
          location: { method: "Export" },
        }),
      },
    ]);

    expect(merged.duplicatesRemoved).toBe(1);
    expect(merged.findings.map((finding) => finding.finding.severity)).toEqual([10, 9]);

    const sqlInjection = merged.findings[1];
    expect(sqlInjection.finding.title).toBe("Strongest report");
    expect(sqlInjection.entrypointIds).toEqual(["EP-006", "EP-002"]);
    expect(sqlInjection.candidateIds).toEqual(["EP-006/F1", "EP-002/F1"]);
  });

  /** A report in OrderHandler.Export, as one agent would file it. */
  const report = (id: string, finding: NonNullable<Parameters<typeof findingWith>[0]>): CandidateFinding => ({
    id,
    entrypointId: id.split("/")[0],
    finding: findingWith({
      ...finding,
      location: { file: "go-orders/internal/api/order_handler.go", className: "OrderHandler", method: "Export", ...finding.location },
    }),
  });

  /** One flaw, told by three agents in their own words and filed under three groups. */
  const noRoleCheck = {
    title: "Export route has no role check",
    description: "The Export handler never checks the role of the user, so every logged-in user can export all orders.",
  };
  const noAdminCheck = {
    title: "Missing admin check in order export",
    description: "Export does not check that the user has the admin role. Any user can export the orders of all customers.",
  };
  const everyUserExports = {
    title: "Every user can export all orders",
    description: "The Export handler checks no role, so the orders of all customers are exported for every user.",
  };
  /** A second flaw in the same function. */
  const brokenQuery = {
    title: "Empty filter builds invalid SQL",
    description: "When no filter is sent the WHERE clause is empty and the database rejects the statement.",
  };

  test("reports at the same lines that tell the same story are one flaw, whatever group they got", async () => {
    const merged = await runMerger([
      report("EP-001/F1", { ...noRoleCheck, group: "missing-authorization", severity: 6, location: { startLine: 40, endLine: 44 } }),
      report("EP-002/F1", { ...noAdminCheck, group: "privilege-escalation", severity: 8, location: { startLine: 40, endLine: 49 } }),
    ]);

    expect(merged.duplicatesRemoved).toBe(1);
    expect(merged.findings).toHaveLength(1);
    expect(merged.findings[0].finding.title).toBe("Missing admin check in order export");
    expect(merged.findings[0].identity).toEndWith("/orderhandler/export/privilege-escalation");
    expect(merged.findings[0].entrypointIds).toEqual(["EP-002", "EP-001"]);
    expect(merged.findings[0].candidateIds).toEqual(["EP-002/F1", "EP-001/F1"]);
  });

  test("two different flaws stay two findings, also at exactly the same lines", async () => {
    const merged = await runMerger([
      report("EP-001/F1", { ...noRoleCheck, group: "missing-authorization", location: { startLine: 40, endLine: 49 } }),
      report("EP-001/F2", { ...brokenQuery, group: "input-validation", location: { startLine: 40, endLine: 49 } }),
    ]);
    expect(merged.duplicatesRemoved).toBe(0);
    expect(merged.findings).toHaveLength(2);
  });

  test("texts are the same story from a similarity of 0.45", async () => {
    const reports = [
      report("EP-001/F1", { group: "missing-authorization", location: { startLine: 40, endLine: 44 } }),
      report("EP-002/F1", { group: "privilege-escalation", location: { startLine: 40, endLine: 49 } }),
    ];
    expect((await runMerger(reports, similarityOf(0.45))).findings).toHaveLength(1);
    expect((await runMerger(reports, similarityOf(0.44))).findings).toHaveLength(2);
  });

  /** Two vulnerabilities through one parameter: the texts share most of their words. */
  const sqlThroughName = {
    title: "SQL injection in search through the name parameter",
    description: "The name parameter of the search request is put into the SQL text without escaping.",
    group: "sql-injection" as const,
  };
  const xssThroughName = {
    title: "Reflected XSS in search through the name parameter",
    description: "The name parameter of the search request is put into the HTML page without escaping.",
    group: "cross-site-scripting" as const,
  };

  test("two alike reports of one analysis are two flaws: the analyzer listed them side by side", async () => {
    const lines = { startLine: 10, endLine: 24 };
    expect(new FindingTextSimilarity().between(findingWith(sqlThroughName), findingWith(xssThroughName))).toBeGreaterThan(0.45);

    const merged = await runMerger([
      report("EP-001/F1", { ...sqlThroughName, location: lines }),
      report("EP-001/F2", { ...xssThroughName, location: lines }),
    ]);
    expect(merged.duplicatesRemoved).toBe(0);
    expect(merged.findings.map((finding) => finding.finding.group).sort()).toEqual(["cross-site-scripting", "sql-injection"]);
  });

  test("they stay two flaws when a second analysis reports one of them again", async () => {
    const lines = { startLine: 10, endLine: 24 };
    const merged = await runMerger([
      report("EP-001/F1", { ...sqlThroughName, location: lines }),
      report("EP-001/F2", { ...xssThroughName, location: lines }),
      report("EP-002/F1", { ...sqlThroughName, location: lines }),
    ]);
    expect(merged.findings.map((finding) => finding.candidateIds).sort()).toEqual([["EP-001/F1", "EP-002/F1"], ["EP-001/F2"]]);
  });

  test("two reports that share no line are not joined through a third report that spans both", async () => {
    const merged = await runMerger(
      [
        report("EP-001/F1", { group: "missing-authentication", location: { startLine: 10, endLine: 12 } }),
        report("EP-002/F1", { group: "missing-authorization", location: { startLine: 10, endLine: 40 } }),
        report("EP-003/F1", { group: "privilege-escalation", location: { startLine: 38, endLine: 40 } }),
      ],
      similarityOf(1),
    );
    expect(merged.findings).toHaveLength(2);
    expect(merged.findings.map((finding) => finding.candidateIds)).not.toContainEqual(expect.arrayContaining(["EP-001/F1", "EP-003/F1"]));
  });

  test("the same story at other lines is another place, not a duplicate", async () => {
    const merged = await runMerger([
      report("EP-001/F1", { ...noRoleCheck, group: "missing-authorization", location: { startLine: 40, endLine: 44 } }),
      report("EP-002/F1", { ...noAdminCheck, group: "privilege-escalation", location: { startLine: 60, endLine: 64 } }),
    ]);
    expect(merged.findings).toHaveLength(2);
  });

  test("the same report at overlapping lines is one flaw, whatever function name the model wrote", async () => {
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
      report("EP-001/F1", { ...noRoleCheck, group: "missing-authorization", location: { startLine: null, endLine: null } }),
      report("EP-002/F1", { ...noAdminCheck, group: "privilege-escalation", location: { startLine: null, endLine: null } }),
    ]);
    expect(merged.findings).toHaveLength(2);
  });

  test("the result does not depend on the order in which reports arrive", async () => {
    const reports = [
      report("EP-001/F1", { ...noRoleCheck, group: "missing-authorization", severity: 6, location: { startLine: 40, endLine: 44 } }),
      report("EP-002/F1", { ...noAdminCheck, group: "privilege-escalation", severity: 8, location: { startLine: 40, endLine: 49 } }),
      report("EP-003/F1", { ...everyUserExports, group: "missing-authentication", severity: 7, location: { startLine: 41, endLine: 46 } }),
      report("EP-004/F1", { ...brokenQuery, group: "input-validation", severity: 3, location: { startLine: 40, endLine: 49 } }),
    ];
    const forwards = await runMerger(reports);
    const backwards = await runMerger([...reports].reverse());

    expect(forwards.findings.map((finding) => finding.identity)).toEqual(backwards.findings.map((finding) => finding.identity));
    expect(forwards.findings.map((finding) => finding.candidateIds)).toEqual([["EP-002/F1", "EP-003/F1", "EP-001/F1"], ["EP-004/F1"]]);
  });
});
