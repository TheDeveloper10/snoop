import { afterAll, describe, expect, test } from "bun:test";
import { FINDING_FAMILIES, FINDING_GROUPS, familyOf } from "../src/domain/FindingGroup";
import { excerptOf } from "../src/report/CodeExcerpt";
import { formatCost, formatDuration } from "../src/report/html";
import { REPORT_SCRIPT } from "../src/report/reportScript";
import { LlmCallRepository, type LlmCallRecord } from "../src/storage/LlmCallRepository";
import { RunRepository } from "../src/storage/RunRepository";
import { RunUsageRepository } from "../src/storage/RunUsageRepository";
import { SnoopDatabase } from "../src/storage/SnoopDatabase";
import { codebaseOf } from "./support/codebase";
import { findingWith } from "./support/findings";
import { ORDER_STORE, phase, renderReport as render, reportCodebase as codebase, reported } from "./support/report";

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

  test("does not count the empty text after the last line break as a line", () => {
    const closed = codebaseOf({ "src/closed.ts": "one\ntwo\n" });
    expect(excerptOf(locationWith(1, 2, "src/closed.ts"), closed)?.lines.map((line) => line.text)).toEqual(["one", "two"]);
    expect(excerptOf(locationWith(3, 3, "src/closed.ts"), closed)).toBeNull();
  });

  test("never cuts a character in two when it shortens a line", () => {
    // The emoji is two code units and sits exactly on the cut.
    const wide = codebaseOf({ "src/wide.ts": `${"x".repeat(239)}😀${"y".repeat(50)}` });
    expect(excerptOf(locationWith(1, 1, "src/wide.ts"), wide)?.lines[0].text).toBe(`${"x".repeat(239)}…`);
  });
});

describe("formatDuration and formatCost", () => {
  test("round first and split after, so a time never reads \"1 min 60 s\"", () => {
    expect(formatDuration(999)).toBe("less than 1 s");
    expect(formatDuration(9_400)).toBe("9.4 s");
    expect(formatDuration(59_940)).toBe("59.9 s");
    expect(formatDuration(59_960)).toBe("1 min 0 s");
    expect(formatDuration(119_600)).toBe("2 min 0 s");
    expect(formatDuration(155_000)).toBe("2 min 35 s");
    expect(formatDuration(3_599_600)).toBe("1 h 0 min");
    expect(formatDuration(3_725_000)).toBe("1 h 2 min");
  });

  test("show small amounts with three decimals and never \"$1.000\"", () => {
    expect(formatCost(0)).toBe("$0");
    expect(formatCost(0.0004)).toBe("less than $0.001");
    expect(formatCost(0.0271)).toBe("$0.027");
    expect(formatCost(0.9996)).toBe("$1.00");
    expect(formatCost(12.5)).toBe("$12.50");
  });
});

describe("finding families", () => {
  test("every group belongs to one family", () => {
    for (const group of FINDING_GROUPS) expect(FINDING_FAMILIES).toContain(familyOf(group));
    expect(familyOf("sql-injection")).toBe("Injection");
    expect(familyOf("logic-error")).toBe("Robustness");
  });

  test("the list of all groups is built from the families, each group once", () => {
    expect(FINDING_GROUPS).toHaveLength(37);
    expect(new Set(FINDING_GROUPS).size).toBe(37);
    expect(FINDING_GROUPS[0]).toBe("sql-injection");
    expect(FINDING_GROUPS.at(-1)).toBe("other");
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
      'data-band="critical" data-kind="vulnerability" data-family="Injection" data-group="command-injection" data-folder="go-orders/internal/api" data-check="confirmed-high"',
    );
    expect(html).toContain('data-band="low" data-kind="bug" data-family="Robustness" data-group="denial-of-service" data-folder="ts-catalog"');
    // The counts a reader sees before the script has run.
    expect(html).toContain('data-facet="band" data-value="high" aria-pressed="false"><span class="dot high" aria-hidden="true"></span><span class="name">High</span> <span class="count">1</span>');
    expect(html).toContain('data-facet="family" data-value="Injection" aria-pressed="false"><span class="name">Injection</span> <span class="count">2</span>');
    expect(html).toContain('data-facet="note" data-value="open" aria-pressed="false"><span class="name">To check</span> <span class="count">3</span>');
  });

  test("leaves out a filter that has only one value", () => {
    const html = render({ findings: [reported(), reported(commandInjection)] });

    expect(html).toContain('data-facet="group"');
    expect(html).not.toContain('data-facet="kind"'); // both are vulnerabilities
    expect(html).not.toContain('data-facet="check"'); // both are confirmed with high confidence
    expect(html).toContain('data-facet="band"'); // severity is always there
  });

  /** The folder of each problem, in the order of the files. */
  function foldersFor(files: string[]): string[] {
    const html = render({ findings: files.map((file) => reported(findingWith({ location: { file } }))) });
    return [...html.matchAll(/data-folder="([^"]*)"/g)].map((match) => match[1]);
  }

  test("splits a folder that holds more than half of the problems into its subfolders", () => {
    expect(foldersFor(["src/api/users.ts", "src/store/files/disk.ts"])).toEqual(["src/api", "src/store"]);
    // No folder holds more than half: the top folders are enough.
    expect(foldersFor(["go-orders/a/x.go", "ts-catalog/b/y.ts", "py-billing/c/z.py"])).toEqual(["go-orders", "ts-catalog", "py-billing"]);
  });

  test("one file outside the folder of the others does not make the folders useless", () => {
    expect(foldersFor(["src/api/a.ts", "src/store/b.ts", "src/auth/c.ts", "main.ts"])).toEqual(["src/api", "src/store", "src/auth", "(top folder)"]);
    expect(
      foldersFor(["src/main/java/com/shop/cart/Cart.java", "src/main/java/com/shop/pay/Pay.java", "src/main/java/com/shop/user/User.java", "src/main/resources/application.properties"]),
    ).toEqual(["src/main/java/com/shop/cart", "src/main/java/com/shop/pay", "src/main/java/com/shop/user", "src/main/resources"]);
  });

  test("reads a path with backslashes like one with slashes", () => {
    expect(foldersFor(["src/api/users.ts", "src\\store\\disk.ts"])).toEqual(["src/api", "src/store"]);
    const html = render({ findings: [reported(findingWith({ location: { file: "src\\store\\disk.ts", startLine: 3, endLine: 3 } }))] });
    expect(html).toContain('<span class="dir">src\\store\\</span><span class="file">disk.ts:3</span>');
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

  test("escapes every text that comes from a model, from the code or from the settings", () => {
    // Each value would close an attribute and open a tag if it reached the page as it is.
    const evil = (field: string) => `"'><img data-field="${field}">`;
    const fields = [
      "title", "description", "exploitation", "evidence", "recommendation", "file", "class", "method", "identity", "verifier", "code",
      "entrypoint", "entrypoint-file", "run", "target", "directory", "language", "skipped", "skipped-file", "reason", "agent", "model", "phase",
    ];
    const finding = findingWith({
      title: evil("title"), description: evil("description"), exploitation: evil("exploitation"), evidence: evil("evidence"), recommendation: evil("recommendation"),
      location: { file: evil("file"), className: evil("class"), method: evil("method"), startLine: 2, endLine: 2 },
    });
    const entrypoint = { id: "EP-001", kind: "http" as const, name: evil("entrypoint"), file: evil("entrypoint-file"), line: 20, symbol: "List", registration: null, details: null, source: "rules" as const, language: "Go" };
    const html = render({
      runId: evil("run"),
      targets: [{ label: evil("target"), directory: evil("directory") }],
      languages: [{ language: evil("language"), files: 1, bytes: 100, percent: 100, hasRules: true }],
      entrypoints: [entrypoint],
      findings: [{ ...reported(finding, { identity: evil("identity"), verifierNote: evil("verifier") }), code: { lines: [{ number: 2, text: evil("code"), marked: true }], cutBeforeLine: null } }],
      notAnalyzed: [{ entrypoint: { ...entrypoint, name: evil("skipped"), file: evil("skipped-file") }, reason: evil("reason") }],
      agents: { [evil("agent")]: { models: [evil("model")], effort: "high", temperature: null } },
      usage: { startedAt: new Date(Date.UTC(2026, 0, 1, 10, 0, 0)), phases: [phase(evil("phase"), 0, 5)] },
    });

    for (const field of fields) expect(html).toContain(`&quot;&#39;&gt;&lt;img data-field=&quot;${field}&quot;&gt;`);
    expect(html).not.toContain("<img");
    expect(html).not.toContain(`"'>`);
    expect(html.match(/<script>/g)).toHaveLength(2);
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

  test("a run that asked no model cost nothing", () => {
    const html = render({ usage: { startedAt: new Date(Date.UTC(2026, 0, 1, 10, 0, 0)), phases: [phase("Language detection", 0, 0), phase("Report", 0, 1)] } });

    expect(html).toContain("<dt>Cost</dt><dd>$0</dd>");
    expect(html).toContain("<dt>Model calls</dt><dd>0</dd>");
    expect(html).toContain("A dash means that the phase did not ask a model in this run.");
    expect(html).not.toContain("not reported");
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
