import { afterAll, describe, expect, test } from "bun:test";
import type { VerifiedFinding } from "../src/domain/Finding";
import { FINDING_FAMILIES, FINDING_GROUPS, familyOf } from "../src/domain/FindingGroup";
import { excerptOf } from "../src/report/CodeExcerpt";
import { HtmlReportRenderer } from "../src/report/HtmlReportRenderer";
import type { ReportData, ReportedFinding } from "../src/report/ReportData";
import { REPORT_SCRIPT } from "../src/report/reportScript";
import { LlmCallRepository, type LlmCallRecord } from "../src/storage/LlmCallRepository";
import { RunRepository } from "../src/storage/RunRepository";
import { RunUsageRepository, type PhaseUsage } from "../src/storage/RunUsageRepository";
import { SnoopDatabase } from "../src/storage/SnoopDatabase";
import { codebaseOf } from "./support/codebase";
import { findingWith } from "./support/findings";

const ORDER_STORE = "go-orders/internal/store/order_store.go";
/** Twelve lines: "line 1" to "line 12". */
const codebase = codebaseOf({ [ORDER_STORE]: Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n") });

function locationWith(startLine: number | null, endLine: number | null, file = ORDER_STORE) {
  return findingWith({ location: { file, startLine, endLine } }).location;
}

describe("excerptOf", () => {
  test("returns the lines of the finding, marked, with two lines around them", () => {
    const excerpt = excerptOf(locationWith(5, 6), codebase);
    expect(excerpt?.lines.map((line) => [line.number, line.text, line.marked])).toEqual([
      [3, "line 3", false], [4, "line 4", false], [5, "line 5", true], [6, "line 6", true], [7, "line 7", false], [8, "line 8", false],
    ]);
    expect(excerpt?.cutBeforeLine).toBeNull();
  });

  test("stays inside the file", () => {
    expect(excerptOf(locationWith(1, null), codebase)?.lines.map((line) => line.number)).toEqual([1, 2, 3]);
    expect(excerptOf(locationWith(12, 40), codebase)?.lines.map((line) => line.number)).toEqual([10, 11, 12]);
  });

  test("has nothing to show for an unknown line, an unknown file or a line the file does not have", () => {
    expect(excerptOf(locationWith(null, null), codebase)).toBeNull();
    expect(excerptOf(locationWith(3, 4, "not/loaded.go"), codebase)).toBeNull();
    expect(excerptOf(locationWith(13, 14), codebase)).toBeNull();
    expect(excerptOf(locationWith(0, 2), codebase)).toBeNull();
  });

  test("cuts faulty code that is very long and says where it really ends", () => {
    const long = codebaseOf({ "src/big.ts": Array.from({ length: 100 }, (_, index) => `row ${index + 1}`).join("\n") });
    const excerpt = excerptOf(locationWith(10, 90, "src/big.ts"), long);
    expect(excerpt?.lines.at(0)?.number).toBe(8);
    expect(excerpt?.lines.at(-1)).toMatchObject({ number: 39, marked: true });
    expect(excerpt?.cutBeforeLine).toBe(90);
  });

  test("shortens a very long line and drops the carriage return of Windows files", () => {
    const odd = codebaseOf({ "src/min.ts": `${"x".repeat(1000)}\r\nshort\r\n` });
    const [first, second] = excerptOf(locationWith(1, 2, "src/min.ts"), odd)!.lines;
    expect(first.text).toHaveLength(241);
    expect(first.text.endsWith("…")).toBe(true);
    expect(second.text).toBe("short");
  });
});

describe("finding families", () => {
  test("every group belongs to one family", () => {
    for (const group of FINDING_GROUPS) expect(FINDING_FAMILIES).toContain(familyOf(group));
    expect(familyOf("sql-injection")).toBe("Injection");
    expect(familyOf("logic-error")).toBe("Robustness");
  });
});

describe("RunUsageRepository", () => {
  const database = new SnoopDatabase(":memory:");
  afterAll(() => database.close());
  const runs = new RunRepository(database);
  const calls = new LlmCallRepository(database);

  function call(phaseRunId: number, overrides: Partial<LlmCallRecord> = {}): LlmCallRecord {
    return {
      runId: "run-1", phaseRunId, agent: "analyzer", subject: "EP-001", attempt: 1, model: "test/model", effort: "low",
      request: {}, response: {}, reasoning: null, content: "{}", error: null,
      promptTokens: 100, completionTokens: 20, reasoningTokens: 0, costUsd: 0.5, startedAt: new Date().toISOString(), durationMs: 10,
      ...overrides,
    };
  }

  test("adds up the model calls of every completed phase, in pipeline order", () => {
    runs.startRun("run-1", ["/repo"], {});
    const merger = runs.startPhase("run-1", 2, "Merger");
    const analyzer = runs.startPhase("run-1", 1, "Analyzer");
    const report = runs.startPhase("run-1", 3, "Report");
    calls.record(call(analyzer));
    calls.record(call(analyzer, { error: "timeout", promptTokens: null, completionTokens: null, costUsd: null }));
    calls.record(call(report)); // the report phase is still running: it must not be listed
    runs.completePhase(analyzer, {});
    runs.completePhase(merger, {});
    // Another run must not leak in.
    runs.startRun("run-2", ["/other"], {});
    runs.completePhase(runs.startPhase("run-2", 1, "Analyzer"), {});

    const usage = new RunUsageRepository(database).usageOf("run-1");

    expect(usage.startedAt).toBeInstanceOf(Date);
    expect(usage.phases.map((phase) => phase.phase)).toEqual(["Analyzer", "Merger"]);
    expect(usage.phases[0]).toMatchObject({ calls: 2, failedCalls: 1, promptTokens: 100, completionTokens: 20, costUsd: 0.5 });
    expect(usage.phases[1]).toMatchObject({ calls: 0, failedCalls: 0, promptTokens: 0, completionTokens: 0, costUsd: null });
    expect(usage.phases[0].finishedAt.getTime()).toBeGreaterThanOrEqual(usage.phases[0].startedAt.getTime());
  });

  test("refuses a run that does not exist", () => {
    expect(() => new RunUsageRepository(database).usageOf("no-such-run")).toThrow("no-such-run");
  });
});

function reported(finding = findingWith(), overrides: Partial<VerifiedFinding> = {}): ReportedFinding {
  const verified: VerifiedFinding = {
    identity: `${finding.location.namespace}/${finding.location.className}/${finding.location.method}/${finding.group}`.toLowerCase(),
    finding,
    entrypointIds: ["EP-001"],
    status: "confirmed",
    confidence: "high",
    verifierNote: "Traced the input to the statement.",
    ...overrides,
  };
  return { ...verified, code: excerptOf(finding.location, codebase) };
}

function phase(name: string, startSecond: number, endSecond: number, usage: Partial<PhaseUsage> = {}): PhaseUsage {
  const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 10, 0, second));
  return { phase: name, startedAt: at(startSecond), finishedAt: at(endSecond), calls: 0, failedCalls: 0, promptTokens: 0, completionTokens: 0, costUsd: null, ...usage };
}

function reportDataWith(overrides: Partial<ReportData> = {}): ReportData {
  const findings = overrides.findings ?? [reported()];
  return {
    runId: "20260101-100000-abcd",
    generatedAt: new Date(Date.UTC(2026, 0, 1, 10, 2, 35)),
    targets: [{ label: "repo", directory: "/repo" }],
    languages: [{ language: "Go", files: 1, bytes: 100, percent: 100, hasRules: true }],
    entrypoints: [{ id: "EP-001", kind: "http", name: "GET /orders", file: "go-orders/internal/api/order_handler.go", line: 20, symbol: "List", registration: null, details: null, source: "rules", language: "Go" }],
    findings,
    notAnalyzed: [],
    statistics: { sourceFiles: 1, entrypoints: 1, analyzedEntrypoints: 1, analyzerFindings: 70, acceptedByCritic: 58, uniqueFindings: 31, reportedFindings: findings.length },
    agents: { analyzer: { models: ["test/analyzer"], effort: "high", temperature: null } },
    usage: {
      startedAt: new Date(Date.UTC(2026, 0, 1, 10, 0, 0)),
      phases: [
        phase("Language detection", 0, 0),
        phase("Analyzer", 1, 80, { calls: 29, failedCalls: 1, promptTokens: 106715, completionTokens: 79283, costUsd: 0.0271 }),
        phase("Critic", 5, 88, { calls: 28, promptTokens: 97175, completionTokens: 34086, costUsd: 0.0182 }),
      ],
    },
    ...overrides,
  };
}

const render = (overrides: Partial<ReportData> = {}) => new HtmlReportRenderer().render(reportDataWith(overrides));

describe("HtmlReportRenderer", () => {
  const commandInjection = findingWith({
    title: "Command injection in export",
    group: "command-injection",
    severity: 9,
    location: { file: "go-orders/internal/api/order_handler.go", className: "OrderHandler", method: "Export", startLine: 52, endLine: 52 },
  });
  const slowLoop = findingWith({
    title: "Slow loop",
    kind: "bug",
    group: "denial-of-service",
    severity: 4,
    location: { file: "ts-catalog/src/list.ts", className: null, method: "list", startLine: null, endLine: null },
  });

  test("lists every problem as a table row and as a sheet, linked by number", () => {
    const html = render({ findings: [reported(commandInjection), reported(), reported(slowLoop)] });

    expect(html).toContain('<a href="#problem-1">1. Command injection in export</a>');
    expect(html).toContain('<article class="problem critical" id="problem-1"');
    expect(html).toContain('<a href="#problem-3">3. Slow loop</a>');
    expect(html).toContain('<article class="problem low" id="problem-3"');
    expect(html.match(/<tr data-problem=/g)).toHaveLength(3);
    expect(html.match(/<article class="problem /g)).toHaveLength(3);
    expect(html).toContain("3 problems found. 2 of them are critical or high: start with those.");
  });

  test("gives every row the values the filters work on", () => {
    const html = render({ findings: [reported(commandInjection), reported(), reported(slowLoop)] });

    expect(html).toContain(
      'data-band="critical" data-kind="vulnerability" data-family="Injection" data-group="command-injection" data-folder="go-orders" data-check="confirmed-high"',
    );
    expect(html).toContain('data-band="low" data-kind="bug" data-family="Robustness" data-group="denial-of-service" data-folder="ts-catalog"');
    // The counts a reader sees before the script has run.
    expect(html).toContain('data-facet="band" data-value="high" aria-pressed="false"><span class="dot high" aria-hidden="true"></span><span class="name">High</span><span class="count">1</span>');
    expect(html).toContain('data-facet="family" data-value="Injection" aria-pressed="false"><span class="name">Injection</span><span class="count">2</span>');
    expect(html).toContain('data-facet="note" data-value="open" aria-pressed="false"><span class="name">To check</span><span class="count">3</span>');
  });

  test("leaves out a filter that has only one value", () => {
    const html = render({ findings: [reported(), reported(commandInjection)] });

    expect(html).toContain('data-facet="group"');
    expect(html).not.toContain('data-facet="kind"'); // both are vulnerabilities
    expect(html).not.toContain('data-facet="check"'); // both are confirmed with high confidence
    expect(html).toContain('data-facet="band"'); // severity is always there
  });

  test("names folders below the folder all files share", () => {
    const inApi = findingWith({ location: { file: "src/api/users.ts" } });
    const inStore = findingWith({ group: "path-traversal", location: { file: "src/store/files/disk.ts" } });
    const html = render({ findings: [reported(inApi), reported(inStore)] });

    expect(html).toContain('data-folder="src/api"');
    expect(html).toContain('data-folder="src/store"');
  });

  test("shows the code of a finding with its faulty lines marked", () => {
    const html = render({ findings: [reported(findingWith({ location: { startLine: 5, endLine: 5 } }))] });

    expect(html).toContain('<span class="line"><span class="no">4</span>line 4</span><span class="line marked"><span class="no">5</span>line 5</span>');
    expect(render({ findings: [reported(slowLoop)] })).not.toContain("The code at this place");
  });

  test("escapes model text everywhere, so it can never become markup or script", () => {
    const hostile = findingWith({
      title: 'Bad </script><script>alert("title")</script>',
      description: "<img src=x onerror=alert(1)>",
      location: { file: ORDER_STORE, className: '"><script>alert(2)</script>', method: "run", startLine: 2, endLine: 2 },
    });
    const html = render({
      findings: [{ ...reported(hostile, { identity: 'id" onclick="alert(3)' }), code: { lines: [{ number: 2, text: "</code><script>alert(4)</script>", marked: true }], cutBeforeLine: null } }],
    });

    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img");
    expect(html).not.toContain('onclick="alert');
    expect(html).toContain("Bad &lt;/script&gt;&lt;script&gt;alert(&quot;title&quot;)&lt;/script&gt;");
    expect(html).toContain('data-key="id&quot; onclick=&quot;alert(3)"');
    // The page has exactly its own two scripts, and the second one is the fixed text.
    expect(html.match(/<script>/g)).toHaveLength(2);
    expect(html).toContain(`<script>${REPORT_SCRIPT}</script>`);
    expect(REPORT_SCRIPT).not.toContain("</script");
  });

  test("warns about problems the final check could not confirm", () => {
    const html = render({ findings: [reported(findingWith(), { status: "unverified", confidence: null, verifierNote: "The verifier agent failed." })] });

    expect(html).toContain("The final check failed for 1 problem, so it is not confirmed.");
    expect(html).toContain('data-check="unverified"');
    expect(html).toContain('<td class="unverified">Not confirmed');
    expect(html).toContain("The final check failed for this problem, so it is not confirmed. The verifier agent failed.");
    expect(html).not.toContain("Why the final check confirmed it");
  });

  test("sums up the problems by family, the most serious family first", () => {
    const html = render({ findings: [reported(commandInjection), reported(), reported(slowLoop)] });

    const injection = html.indexOf('data-pick-facet="family" data-pick-value="Injection"');
    const robustness = html.indexOf('data-pick-facet="family" data-pick-value="Robustness"');
    expect(injection).toBeGreaterThan(-1);
    expect(injection).toBeLessThan(robustness);
    expect(html).not.toContain('data-pick-value="Web"');
  });

  test("shows how many possible problems each step took away", () => {
    const html = render();

    expect(html).toMatch(/Kept by the critic<\/th>\s*<td class="number"><strong>58<\/strong><\/td>[\s\S]*?<td>12 rejected<\/td>/);
    expect(html).toMatch(/Left after duplicates were removed<\/th>[\s\S]*?<td>27 duplicates<\/td>/);
    expect(html).toMatch(/In this report after the final check<\/th>[\s\S]*?<td>30 rejected<\/td>/);
  });

  test("shows the time and the cost of the run and of every phase", () => {
    const html = render();

    expect(html).toContain("<dt>Run time</dt><dd>2 min 35 s</dd>");
    expect(html).toContain("<dt>Cost</dt><dd>$0.045</dd>");
    expect(html).toContain('<dt>Model calls</dt><dd>57 <span class="sub">1 failed</span></dd>');
    expect(html).toContain('<dt>Tokens</dt><dd>203,890 in <span class="sub">113,369 out</span></dd>');
    expect(html).toMatch(/Analyzer<\/th>\s*<td class="number">1 min 19 s<\/td>\s*<td class="number">29<\/td>\s*<td class="number">106,715<\/td>\s*<td class="number">79,283<\/td>\s*<td class="number">\$0\.027<\/td>/);
    expect(html).toContain('Critic<span class="sub">at the same time as Analyzer</span>');
    // A phase without a model has no calls, tokens or cost to show.
    expect(html).toMatch(/Language detection<\/th>\s*<td class="number">less than 1 s<\/td>\s*<td class="number">&ndash;<\/td>/);
  });

  test("says so when the provider reports no prices", () => {
    const html = render({ usage: { startedAt: new Date(Date.UTC(2026, 0, 1, 10, 0, 0)), phases: [phase("Analyzer", 1, 80, { calls: 2, costUsd: null })] } });

    expect(html).toContain("<dt>Cost</dt><dd>not reported by the provider</dd>");
    expect(html).toContain('<td class="number">not reported</td>');
    expect(html).not.toContain("$0");
  });

  test("a run without problems still gives a complete page", () => {
    const html = render({ findings: [] });

    expect(html).toContain("No problems were confirmed.");
    expect(html).toContain("Nothing to show.");
    expect(html).not.toContain("What to fix first");
    expect(html).not.toContain("<tr data-problem=");
    expect(html).toContain("About this run");
  });
});
