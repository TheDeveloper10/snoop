import type { VerifiedFinding } from "../../src/domain/Finding";
import { excerptOf } from "../../src/report/CodeExcerpt";
import { HtmlReportRenderer } from "../../src/report/HtmlReportRenderer";
import type { ReportData, ReportedFinding } from "../../src/report/ReportData";
import type { PhaseUsage } from "../../src/storage/RunUsageRepository";
import { codebaseOf } from "./codebase";
import { findingWith } from "./findings";

export const ORDER_STORE = "go-orders/internal/store/order_store.go";

/** One file of twelve lines: "line 1" to "line 12". */
export const reportCodebase = codebaseOf({ [ORDER_STORE]: Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n") });

/** A finding as the report gets it: confirmed with high confidence unless a test says otherwise. */
export function reported(finding = findingWith(), overrides: Partial<VerifiedFinding> = {}): ReportedFinding {
  const verified: VerifiedFinding = {
    identity: `${finding.location.namespace}/${finding.location.className}/${finding.location.method}/${finding.group}`.toLowerCase(),
    finding,
    entrypointIds: ["EP-001"],
    status: "confirmed",
    confidence: "high",
    verifierNote: "Traced the input to the statement.",
    ...overrides,
  };
  return { ...verified, code: excerptOf(finding.location, reportCodebase) };
}

/** A finished phase; the times are seconds after 10:00:00. */
export function phase(name: string, startSecond: number, endSecond: number, usage: Partial<PhaseUsage> = {}): PhaseUsage {
  const at = (second: number) => new Date(Date.UTC(2026, 0, 1, 10, 0, second));
  return { phase: name, startedAt: at(startSecond), finishedAt: at(endSecond), calls: 0, failedCalls: 0, promptTokens: 0, completionTokens: 0, costUsd: null, ...usage };
}

/** Every finding is an entry of its own, unless a test says which findings are one problem at several places. */
export function reportDataWith(overrides: Partial<ReportData> = {}): ReportData {
  const findings = overrides.findings ?? [reported()];
  return {
    runId: "20260101-100000-abcd",
    generatedAt: new Date(Date.UTC(2026, 0, 1, 10, 2, 35)),
    targets: [{ label: "repo", directory: "/repo" }],
    languages: [{ language: "Go", files: 1, bytes: 100, percent: 100, hasRules: true }],
    entrypoints: [{ id: "EP-001", kind: "http", name: "GET /orders", file: "go-orders/internal/api/order_handler.go", line: 20, symbol: "List", registration: null, details: null, source: "rules", language: "Go" }],
    findings,
    problems: findings.map((finding) => ({ finding, otherPlaces: [] })),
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

export function renderReport(overrides: Partial<ReportData> = {}): string {
  return new HtmlReportRenderer().render(reportDataWith(overrides));
}
