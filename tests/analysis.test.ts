import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AnalyseCommand } from "../src/cli/AnalyseCommand";
import type { AppConfig } from "../src/config/AppConfig";
import type { Strategy } from "../src/phases/AnalysisPipelineFactory";
import type { RunEvent } from "../src/progress/RunEvent";
import { SnoopDatabase } from "../src/storage/SnoopDatabase";
import { SAMPLE_PROJECT } from "./support/codebase";
import { FakeLlmClient, userPromptOf } from "./support/FakeLlmClient";
import { findingWith } from "./support/findings";

const workFolder = mkdtempSync(join(tmpdir(), "snoop-test-"));
const openedDatabases: SnoopDatabase[] = [];

function openDatabase(path: string): SnoopDatabase {
  const database = new SnoopDatabase(path);
  openedDatabases.push(database);
  return database;
}

afterAll(() => {
  for (const database of openedDatabases) database.close();
  rmSync(workFolder, { recursive: true, force: true });
});

const agent = (model: string) => ({ models: [model], effort: "low" as const, temperature: null });

function configWith(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    llm: { name: "openrouter", apiKey: "secret-key-of-the-test", baseUrl: "https://gateway.test" },
    agents: { scout: agent("test/scout"), analyzer: agent("test/analyzer"), critic: agent("test/critic"), verifier: agent("test/verifier") },
    sqlitePath: join(workFolder, `${crypto.randomUUID()}.sqlite`),
    maxConcurrentAgents: 4,
    maxContextTokens: 150_000,
    maxContextDepth: 6,
    scoutBatchTokens: 40_000,
    ...overrides,
  };
}

/** Reads the JSON of a <tag>...</tag> section of a prompt. */
function section(prompt: string, tag: string): any {
  const match = new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt);
  if (!match) throw new Error(`The prompt has no <${tag}> section`);
  return JSON.parse(match[1]);
}

const sqlInjection = findingWith({ severity: 7 });
const commandInjection = findingWith({
  title: "Command injection in <script>export</script>",
  group: "command-injection",
  severity: 9,
  location: { file: "go-orders/internal/api/order_handler.go", className: "OrderHandler", method: "Export", startLine: 52, endLine: 52 },
});
const styleComplaint = findingWith({
  title: "Variable name is too short",
  kind: "bug",
  group: "other",
  severity: 2,
  location: { file: "go-orders/internal/api/order_handler.go", className: "OrderHandler", method: "List" },
});
/** The SQL injection again, with the path as a model can write it: backslashes, a folder left out, a line number. */
const sqlInjectionWithSloppyPath = findingWith({ severity: 7, location: { file: "internal\\store\\order_store.go:20" } });
const flawInInventedFile = findingWith({
  title: "Flaw in a file nobody has",
  group: "path-traversal",
  location: { file: "go-orders/internal/store/ghost_store.go", className: "GhostStore", method: "Find" },
});
const weakGuess = findingWith({
  title: "Maybe a race condition",
  kind: "bug",
  group: "race-condition",
  severity: 5,
  location: { file: "go-orders/internal/service/order_service.go", className: "OrderService", method: "Cancel" },
});

/** A scripted model: plays all five agents for the sample project. */
function scriptedModel(): FakeLlmClient {
  return new FakeLlmClient({
    "entrypoint-scout": (request) => {
      const prompt = userPromptOf(request);
      if (!prompt.includes('<file path="ts-catalog/src/server.ts"')) return { entrypoints: [] };
      return {
        entrypoints: [
          { file: "ts-catalog/src/server.ts", line: 5, symbol: null, kind: "main", name: "catalog server start", reason: "Starts the HTTP server." },
          // Already found by the rules (same handler): must not appear twice.
          { file: "ts-catalog/src/controllers/productController.ts", line: 5, symbol: "search", kind: "http", name: "search products", reason: "duplicate" },
          // A file the model was never shown: must be ignored.
          { file: "ts-catalog/src/ghost.ts", line: 1, symbol: null, kind: "http", name: "ghost", reason: "invented" },
        ],
      };
    },
    "context-scout": (request) => {
      const prompt = userPromptOf(request);
      const isBackupRoute = section(prompt, "entrypoint").name === "POST /admin/backup";
      const offered: string[] = section(prompt, "other_project_files");
      return {
        missingFiles: isBackupRoute && offered.includes("ts-catalog/src/server.ts")
          ? [{ path: "ts-catalog/src/server.ts", reason: "Mounts the admin router." }, { path: "invented/file.ts", reason: "?" }]
          : [],
      };
    },
    analyzer: (request) => {
      const prompt = userPromptOf(request);
      const entrypoint = section(prompt, "entrypoint");
      if (entrypoint.name === "GET /statements/download") return "I cannot answer in JSON.";

      const findings = [];
      if (prompt.includes('<file path="go-orders/internal/store/order_store.go"')) {
        findings.push(entrypoint.name === "GET /orders" ? sqlInjectionWithSloppyPath : sqlInjection);
      }
      if (entrypoint.name === "GET /admin/export") findings.push(flawInInventedFile, commandInjection);
      if (entrypoint.name === "GET /orders") findings.push(styleComplaint);
      if (entrypoint.name === "POST /orders/{id}/cancel") findings.push(weakGuess);
      return { findings };
    },
    critic: (request) => {
      const findings: Array<{ findingId: string; title: string; severity: number; exploitation: string }> =
        section(userPromptOf(request), "analyzer_findings");
      return {
        reviews: findings.map((finding) => ({
          findingId: finding.findingId,
          verdict: [styleComplaint.title, flawInInventedFile.title].includes(finding.title) ? "reject" : "keep",
          reason: "Checked against the code.",
          severity: finding.title === sqlInjection.title ? 8 : finding.severity,
          exploitation: finding.exploitation,
        })),
      };
    },
    verifier: (request) => {
      const finding = section(userPromptOf(request), "finding");
      return {
        verdict: finding.title === weakGuess.title ? "rejected" : "confirmed",
        confidence: "high",
        reason: "Traced the input to the statement.",
        title: finding.title,
        severity: finding.severity,
        description: finding.description,
        exploitation: finding.exploitation,
        recommendation: finding.recommendation,
      };
    },
  });
}

async function analyse(strategy: Strategy, config = configWith(), model = scriptedModel()) {
  const events: RunEvent[] = [];
  const reportPath = join(workFolder, `${crypto.randomUUID()}.html`);
  const command = new AnalyseCommand(config, () => model, { handle: (event) => void events.push(event) });
  const summary = await command.execute({ targets: [SAMPLE_PROJECT], strategy, reportPath });

  const database = openDatabase(config.sqlitePath);
  const query = (sql: string) => database.connection.query(sql).all() as any[];
  const phaseOutput = (name: string) => JSON.parse(query(`SELECT output_json FROM phase_runs WHERE name = '${name}'`)[0].output_json);
  return { summary, events, model, query, phaseOutput, report: readFileSync(reportPath, "utf8") };
}

describe("snoop analyse (hybrid) on the sample project, with a scripted model", async () => {
  const { summary, events, model, query, phaseOutput, report } = await analyse("hybrid");

  test("the scout agent adds entrypoints the rules missed, without duplicates or invented files", () => {
    const { entrypoints } = phaseOutput("Entrypoint discovery");
    expect(entrypoints).toHaveLength(26); // 25 from the rules + 1 from the scout
    expect(entrypoints.filter((entrypoint: any) => entrypoint.source === "llm").map((entrypoint: any) => entrypoint.name)).toEqual([
      "catalog server start",
    ]);
  });

  test("the scout agent completes a context; paths it invents are ignored", () => {
    const { contexts } = phaseOutput("Context collection");
    const backup = contexts.find((context: any) => context.files[0].path === "ts-catalog/src/routes/admin.ts");
    expect(backup.files.map((file: any) => [file.path, file.addedBy])).toEqual([
      ["ts-catalog/src/routes/admin.ts", "rules"],
      ["ts-catalog/src/server.ts", "llm"],
      // server.ts brings its direct imports along, but not everything behind them.
      ["ts-catalog/src/routes/products.ts", "rules"],
    ]);
  });

  test("a database layer is analyzed on its own, also when other entrypoints reach it", () => {
    const { entrypoints } = phaseOutput("Entrypoint discovery");
    const layers = entrypoints.filter((entrypoint: any) => entrypoint.kind === "database");
    expect(layers.length).toBeGreaterThan(0);
    for (const layer of layers) {
      expect(model.requestsOf("analyzer").some((request) => request.trace.subject === layer.id)).toBe(true);
    }
  });

  test("the analyzer gets the entrypoint as JSON and the code with line numbers", () => {
    const prompt = userPromptOf(model.requestsOf("analyzer")[0]);
    expect(section(prompt, "entrypoint")).toMatchObject({ id: "EP-001", kind: "main" });
    expect(prompt).toContain('<file path="go-orders/cmd/server/main.go" language="Go" note="the entrypoint is in this file">');
    expect(prompt).toContain("13| func main() {");
  });

  test("an entrypoint whose analyzer fails is flagged, and the run goes on", () => {
    const { failed } = phaseOutput("Analyzer");
    expect(failed.map((entry: any) => entry.entrypoint.name)).toEqual(["GET /statements/download"]);
    expect(summary.notAnalyzedEntrypoints).toBe(1);
  });

  test("a path that is written slightly wrong is corrected, and the correction is logged", () => {
    const candidates = phaseOutput("Analyzer").analyses.flatMap((analysis: any) => analysis.findings);
    const sqlInjections = candidates.filter((entry: any) => entry.finding.title === sqlInjection.title);
    expect(sqlInjections.every((entry: any) => entry.finding.location.file === "go-orders/internal/store/order_store.go")).toBe(true);

    const steps = events.flatMap((event) => (event.type === "step" ? [event.message] : []));
    expect(steps.filter((step) => step.includes("was read as"))).toEqual([
      expect.stringMatching(/^EP-\d+\/F1: the file "internal\\store\\order_store\.go:20" was read as "go-orders\/internal\/store\/order_store\.go"\.$/),
    ]);
  });

  test("a finding in a file that does not exist is not removed: the critic gets it and decides", () => {
    const candidates = phaseOutput("Analyzer").analyses.flatMap((analysis: any) => analysis.findings);
    const invented = candidates.find((entry: any) => entry.finding.title === flawInInventedFile.title);
    expect(invented.finding.location.file).toBe("go-orders/internal/store/ghost_store.go");
    expect(model.requestsOf("critic").some((request) => userPromptOf(request).includes(flawInInventedFile.title))).toBe(true);

    const steps = events.flatMap((event) => (event.type === "step" ? [event.message] : []));
    expect(steps).toContainEqual(expect.stringContaining('points at "go-orders/internal/store/ghost_store.go", which fits no file of the analyzed code'));
  });

  test("the critic rejects weak findings and corrects severities", () => {
    const { accepted, rejected } = phaseOutput("Critic");
    expect(rejected.map((entry: any) => entry.finding.title).sort()).toEqual([flawInInventedFile.title, styleComplaint.title]);
    expect(accepted.filter((entry: any) => entry.finding.title === sqlInjection.title).every((entry: any) => entry.finding.severity === 8)).toBe(true);
  });

  test("the merger keeps one finding per identifier", () => {
    const { findings, duplicatesRemoved } = phaseOutput("Merger");
    expect(findings.map((finding: any) => finding.identity)).toEqual([
      "github.com/vulnerable-shop/orders/internal/api/orderhandler/export/command-injection",
      "github.com/vulnerable-shop/orders/internal/store/orderstore/findbyownerandstatus/sql-injection",
      "github.com/vulnerable-shop/orders/internal/service/orderservice/cancel/race-condition",
    ]);
    expect(duplicatesRemoved).toBe(5); // the SQL injection was reported from six entrypoints, once with a sloppy path
    expect(findings[1].entrypointIds).toHaveLength(6);
  });

  test("the verifier takes the final decision", () => {
    const { reportable, rejected } = phaseOutput("Verifier");
    expect(reportable.map((finding: any) => [finding.finding.severity, finding.status])).toEqual([[9, "confirmed"], [8, "confirmed"]]);
    expect(rejected.map((entry: any) => entry.finding.title)).toEqual([weakGuess.title]);
    expect(model.requestsOf("verifier")).toHaveLength(3);
  });

  test("the report lists findings by severity, escapes model text and flags what was not analyzed", () => {
    expect(summary).toMatchObject({ findings: 2, highestSeverity: 9 });
    expect(report.indexOf("1. Command injection")).toBeLessThan(report.indexOf("2. SQL injection"));
    expect(report).toContain("&lt;script&gt;export&lt;/script&gt;");
    expect(report).not.toContain("<script>export");
    expect(report).toContain("Entrypoints that were not analyzed");
    expect(report).toContain("GET /statements/download");
    expect(report).not.toContain(weakGuess.title);
  });

  test("the report shows the code a finding points at and what the run took", () => {
    // The SQL injection is at lines 20-21 of order_store.go.
    expect(report).toContain('<span class="line marked"><span class="no">20</span>');
    expect(report).toContain("FROM orders WHERE owner_id = $1 AND status = &#39;&quot; + status");
    // Three verifier calls of the scripted model, each priced at $0.001.
    expect(report).toMatch(/Verifier<\/th>\s*<td class="number">[^<]+<\/td>\s*<td class="number">3<\/td>[\s\S]*?<td class="number">\$0\.003<\/td>/);
    expect(report).not.toMatch(/<th scope="row">Report</);
  });

  test("every phase input and output is stored", () => {
    const phases = query("SELECT name, status, input_json, output_json FROM phase_runs ORDER BY position");
    expect(phases.map((phase) => phase.name)).toEqual([
      "Language detection", "Entrypoint discovery", "Context collection", "Analyzer", "Critic", "Merger", "Verifier", "Report",
    ]);
    for (const phase of phases) {
      expect(phase.status).toBe("completed");
      expect(JSON.parse(phase.input_json)).not.toBeNull();
      expect(JSON.parse(phase.output_json)).not.toBeNull();
    }
    // Each phase's input is the previous phase's output.
    for (let index = 1; index < phases.length; index++) expect(phases[index].input_json).toBe(phases[index - 1].output_json);
  });

  test("every model query and response is stored, with thinking, tokens and its phase", () => {
    const calls = query("SELECT * FROM llm_calls");
    expect(calls).toHaveLength(model.requests.length);
    for (const call of calls) {
      expect(JSON.parse(call.request_json)).toHaveProperty("systemPrompt");
      expect(call.reasoning).toStartWith("thinking about");
      expect(call.content).not.toBeNull();
      expect(call.phase_run_id).not.toBeNull();
    }
    const byAgent = query("SELECT agent, COUNT(*) AS calls FROM llm_calls GROUP BY agent ORDER BY agent");
    expect(byAgent.map((row) => row.agent)).toEqual(["analyzer", "context-scout", "critic", "entrypoint-scout", "verifier"]);
    // The analyzer that never answered in JSON was asked three times; every attempt is stored.
    const attempts = query("SELECT attempt FROM llm_calls WHERE agent = 'analyzer' AND content LIKE 'I cannot%' ORDER BY attempt");
    expect(attempts.map((row) => row.attempt)).toEqual([1, 2, 3]);
  });

  test("the run and all its steps are stored, and the API key is not", () => {
    const [run] = query("SELECT * FROM runs");
    expect(run.status).toBe("completed");
    expect(run.settings_json).toContain("test/analyzer");
    expect(run.settings_json).not.toContain("secret-key-of-the-test");

    const eventTypes = new Set(query("SELECT type FROM run_events").map((row) => row.type));
    for (const type of ["run-started", "phase-started", "step", "work-progress", "agent-started", "agent-finished", "phase-finished", "run-finished"]) {
      expect(eventTypes.has(type)).toBe(true);
    }
    expect(query("SELECT COUNT(*) AS count FROM run_events")[0].count).toBe(events.length);
    expect(events.at(-1)).toMatchObject({ type: "run-finished", usage: { calls: model.requests.length, failedCalls: 0 } });
  });
});

describe("snoop analyse, other settings", () => {
  test("strategy 'rules' never calls the scout agent", async () => {
    const { model, phaseOutput } = await analyse("rules");
    expect(model.requestsOf("entrypoint-scout")).toHaveLength(0);
    expect(model.requestsOf("context-scout")).toHaveLength(0);
    expect(phaseOutput("Entrypoint discovery").entrypoints).toHaveLength(25);
  });

  test("an entrypoint whose context is too large is skipped and flagged, not analyzed", async () => {
    const { summary, model, phaseOutput, report } = await analyse("rules", configWith({ maxContextTokens: 700 }));
    const { contexts, skipped } = phaseOutput("Context collection");

    expect(skipped.length).toBeGreaterThan(0);
    expect(contexts.length + skipped.length).toBe(25);
    const analyzedEntrypoints = new Set(model.requestsOf("analyzer").map((request) => request.trace.subject));
    expect(analyzedEntrypoints.size).toBe(contexts.length);
    expect(skipped[0].reason).toContain("too large");
    expect(summary.notAnalyzedEntrypoints).toBeGreaterThanOrEqual(skipped.length);
    expect(report).toContain("The context is too large");
  });

  test("the critic reviews an analysis while other entrypoints are still being analyzed", async () => {
    let criticHasStarted!: () => void;
    const firstCriticCall = new Promise<void>((resolve) => (criticHasStarted = resolve));
    const tooLate = Bun.sleep(3000).then(() => { throw new Error("The critic did not start before the analyzer was finished."); });

    const model = scriptedModel();
    const answer = model.complete.bind(model);
    model.complete = async (request) => {
      if (request.trace.agent === "critic") criticHasStarted();
      // One analysis is not finished until a critic has started on another one.
      if (request.trace.agent === "analyzer" && userPromptOf(request).includes('"name": "GET /orders"')) await Promise.race([firstCriticCall, tooLate]);
      return answer(request);
    };

    const { events, query } = await analyse("rules", configWith(), model);

    const order = events.map((event) => ("phase" in event ? `${event.type} ${event.phase}` : event.type));
    expect(order.indexOf("phase-started Critic")).toBeLessThan(order.indexOf("phase-finished Analyzer"));
    expect(order.indexOf("phase-finished Analyzer")).toBeLessThan(order.indexOf("phase-finished Critic"));
    // Every model call is still filed under its own phase.
    expect(query("SELECT DISTINCT c.agent, p.name FROM llm_calls c JOIN phase_runs p ON p.id = c.phase_run_id ORDER BY c.agent")).toEqual([
      { agent: "analyzer", name: "Analyzer" },
      { agent: "critic", name: "Critic" },
      { agent: "verifier", name: "Verifier" },
    ]);
  });

  test("when the analyzer fails for every entrypoint the run fails instead of writing an empty report", async () => {
    const brokenModel = new FakeLlmClient({ analyzer: () => { throw new Error("HTTP 401: bad key"); } });
    const command = new AnalyseCommand(configWith(), () => brokenModel, { handle: () => {} });
    const attempt = command.execute({ targets: [SAMPLE_PROJECT], strategy: "rules", reportPath: join(workFolder, "never.html") });

    expect(attempt).rejects.toThrow("The analyzer failed for all 25 entrypoints. First error: HTTP 401: bad key");
    await attempt.catch(() => {});
  });

  test("a run that fails is recorded as failed", async () => {
    const config = configWith();
    const command = new AnalyseCommand(config, () => scriptedModel(), { handle: () => {} });
    const attempt = command.execute({ targets: [join(workFolder, "does-not-exist")], strategy: "rules", reportPath: null });

    expect(attempt).rejects.toThrow("does not exist");
    await attempt.catch(() => {});
    const database = openDatabase(config.sqlitePath);
    expect(database.connection.query("SELECT status, error FROM runs").all()).toEqual([
      { status: "failed", error: expect.stringContaining("does not exist") },
    ]);
  });
});
