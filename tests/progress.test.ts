import { describe, expect, test } from "bun:test";
import { ConsoleProgressReporter } from "../src/progress/ConsoleProgressReporter";
import type { RunEvent } from "../src/progress/RunEvent";

function report(isInteractive: boolean, events: RunEvent[]): string {
  let output = "";
  const reporter = new ConsoleProgressReporter({ isInteractive, write: (text) => void (output += text) });
  for (const event of events) reporter.handle(event);
  return output;
}

const events: RunEvent[] = [
  { type: "phase-started", phase: "Analyzer", position: 4, totalPhases: 8 },
  { type: "work-progress", phase: "Analyzer", unit: "entrypoints", done: 0, failed: 0, total: 3 },
  { type: "agent-started", agent: "analyzer", subject: "EP-001", pool: { running: 2, queued: 1 } },
  { type: "work-progress", phase: "Analyzer", unit: "entrypoints", done: 2, failed: 1, total: 3 },
  { type: "agent-finished", agent: "analyzer", subject: "EP-001", succeeded: true, durationMs: 10, pool: { running: 0, queued: 0 } },
  { type: "phase-finished", phase: "Analyzer", position: 4, totalPhases: 8, durationMs: 61_000, summary: "5 possible findings" },
];

describe("ConsoleProgressReporter", () => {
  test("on a terminal: one status line with phase, progress, running and queued agents, redrawn in place", () => {
    const output = report(true, events);

    expect(output).toContain("[4/8] Analyzer ...\n");
    expect(output).toContain("\r\x1b[2K[4/8] Analyzer | 0/3 entrypoints done | 2 agents running | 1 queued");
    expect(output).toContain("\r\x1b[2K[4/8] Analyzer | 2/3 entrypoints done | 1 failed | 2 agents running | 1 queued");
    // The status line is cleared before the phase result is printed.
    expect(output).toEndWith("\r\x1b[2K[4/8] Analyzer done in 1m 1s - 5 possible findings\n");
  });

  test("two phases that work at the same time share the status line", () => {
    const output = report(true, [
      { type: "phase-started", phase: "Analyzer", position: 4, totalPhases: 8 },
      { type: "phase-started", phase: "Critic", position: 5, totalPhases: 8, alongside: "Analyzer" },
      { type: "work-progress", phase: "Analyzer", unit: "entrypoints", done: 0, failed: 0, total: 3 },
      { type: "work-progress", phase: "Critic", unit: "entrypoints", done: 0, failed: 0, total: 0 },
      { type: "work-progress", phase: "Analyzer", unit: "entrypoints", done: 2, failed: 0, total: 3 },
      { type: "work-progress", phase: "Critic", unit: "entrypoints", done: 1, failed: 0, total: 2 },
      { type: "phase-finished", phase: "Analyzer", position: 4, totalPhases: 8, durationMs: 900, summary: "5 possible findings" },
      { type: "work-progress", phase: "Critic", unit: "entrypoints", done: 3, failed: 0, total: 3 },
      { type: "phase-finished", phase: "Critic", position: 5, totalPhases: 8, durationMs: 950, summary: "4 findings kept" },
    ]);

    expect(output).toContain("[5/8] Critic ... (takes each result of Analyzer as soon as it is ready)\n");
    expect(output).toContain("[4/8] Analyzer | 0/3 entrypoints done | [5/8] Critic | waiting for entrypoints | 0 agents running | 0 queued");
    expect(output).toContain("[4/8] Analyzer | 2/3 entrypoints done | [5/8] Critic | 1/2 entrypoints done | 0 agents running | 0 queued");
    expect(output).toContain("[4/8] Analyzer done in 900ms - 5 possible findings\n");
    // Once the analyzer is done, only the critic is left on the status line.
    expect(output).toContain("\r\x1b[2K[5/8] Critic | 3/3 entrypoints done | 0 agents running | 0 queued");
    expect(output).toEndWith("[5/8] Critic done in 950ms - 4 findings kept\n");
  });

  test("a run on a provider that reports no prices says so", () => {
    const usage = { calls: 3, failedCalls: 0, promptTokens: 300, completionTokens: 60, costUsd: null };
    expect(report(false, [{ type: "run-finished", runId: "r", durationMs: 1200, usage }])).toContain("cost: not reported by the provider");
  });

  test("in a log file: plain lines, no control characters", () => {
    const output = report(false, events);

    expect(output).not.toContain("\x1b");
    expect(output).toContain("[4/8] Analyzer | 0/3 entrypoints done | 0 agents running | 0 queued\n");
    expect(output).toContain("[4/8] Analyzer | 2/3 entrypoints done | 1 failed | 0 agents running | 0 queued\n");
    expect(output).toEndWith("[4/8] Analyzer done in 1m 1s - 5 possible findings\n");
  });
});
