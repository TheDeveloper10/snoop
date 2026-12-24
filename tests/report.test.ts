import { describe, expect, test } from "bun:test";
import type { Finding, VerifiedFinding } from "../src/domain/Finding";
import { FindingTextSimilarity } from "../src/domain/FindingTextSimilarity";
import { HtmlReportRenderer } from "../src/report/HtmlReportRenderer";
import type { ReportData } from "../src/report/ReportData";
import { SimilarFindingGrouper } from "../src/report/SimilarFindingGrouper";
import { findingWith } from "./support/findings";

const grouper = new SimilarFindingGrouper(new FindingTextSimilarity());
/** A grouper for which every two texts are alike by a fixed number. */
const grouperWithSimilarity = (value: number) => new SimilarFindingGrouper({ between: () => value } as unknown as FindingTextSimilarity);

const verified = (finding: Finding): VerifiedFinding => ({
  identity: `${finding.location.file}/${finding.group}`,
  finding,
  entrypointIds: [],
  status: "confirmed",
  confidence: "high",
  verifierNote: "Checked against the code.",
});

/** One mistake made in several seeding scripts, each told in slightly different words. */
const openScript = (file: string, severity: number, table: string): VerifiedFinding =>
  verified(
    findingWith({
      title: `Unauthenticated seeding script writes to ${table}`,
      group: "missing-authentication",
      severity,
      description: `The seeding script ${file} has no login check. Every visitor can run it and it inserts thousands of rows into ${table}.`,
      location: { file, className: null, method: null, startLine: 7, endLine: 20 },
    }),
  );
const users = openScript("seed/UserInserts.php", 7, "Users");
const cards = openScript("seed/CardInserts.php", 6, "Cards");
const decks = openScript("seed/DeckInserts.php", 5, "Decks");
const sqlInjection = verified(findingWith({ severity: 8 }));

describe("SimilarFindingGrouper", () => {
  test("the same problem at several places is one entry, led by the most severe place", () => {
    const problems = grouper.group([sqlInjection, users, cards, decks]);

    expect(problems).toEqual([
      { finding: sqlInjection, otherPlaces: [] },
      { finding: users, otherPlaces: [cards, decks] },
    ]);
  });

  test("no finding is lost", () => {
    const findings = [sqlInjection, users, cards, decks];
    const shown = grouper.group(findings).flatMap(({ finding, otherPlaces }) => [finding, ...otherPlaces]);
    expect(shown).toHaveLength(findings.length);
    expect(new Set(shown)).toEqual(new Set(findings));
  });

  test("the same words under another group are another problem", () => {
    const asInjection = verified({ ...cards.finding, group: "sql-injection" });
    expect(grouper.group([users, asInjection])).toHaveLength(2);
  });

  test("two problems of one group with different texts stay two entries", () => {
    const noRoleCheck = verified(
      findingWith({
        title: "Export route has no role check",
        group: "missing-authentication",
        description: "The Export handler never checks the role of the user.",
      }),
    );
    expect(grouper.group([users, noRoleCheck])).toHaveLength(2);
  });

  test("texts are one problem from a similarity of 0.55", () => {
    expect(grouperWithSimilarity(0.55).group([users, cards])).toHaveLength(1);
    expect(grouperWithSimilarity(0.54).group([users, cards])).toHaveLength(2);
  });
});

describe("HtmlReportRenderer", () => {
  function render(findings: VerifiedFinding[]): string {
    const data: ReportData = {
      runId: "test-run",
      generatedAt: new Date("2026-01-02T03:04:00Z"),
      targets: [{ label: "shop", directory: "/code/shop" }],
      languages: [],
      entrypoints: [],
      findings,
      problems: grouper.group(findings),
      notAnalyzed: [],
      statistics: {
        sourceFiles: 10,
        entrypoints: 4,
        analyzedEntrypoints: 4,
        analyzerFindings: 9,
        acceptedByCritic: 7,
        uniqueFindings: findings.length,
        reportedFindings: findings.length,
      },
      agents: {},
    };
    return new HtmlReportRenderer().render(data);
  }

  test("shows a problem found at several places once, with every place", () => {
    const html = render([sqlInjection, users, cards, decks]);

    expect(html).toContain("4 problems found.");
    expect(html).toContain("the list below has 2 entries");
    expect(html).toContain("The same problem at 2 other places");
    expect(html).toContain('<span class="tag">3 places</span>');
    for (const place of ["seed/UserInserts.php:7-20", "seed/CardInserts.php:7-20", "seed/DeckInserts.php:7-20"]) {
      expect(html).toContain(`<code>${place}</code>`);
    }
    // Two entries are numbered; the other places are inside the second one.
    expect(html.match(/<article class="finding /g)).toHaveLength(2);
    expect(html.match(/<details class="other-place /g)).toHaveLength(2);
    expect(html).toContain("Unauthenticated seeding script writes to Decks");
  });

  test("counts every place in the severity tiles", () => {
    const html = render([sqlInjection, users, cards, decks]);
    expect(html).toContain('<div class="tile high"><span class="count">2</span>');
    expect(html).toContain('<div class="tile medium"><span class="count">2</span>');
  });

  test("a closed place still shows its own confidence, and that its final check failed", () => {
    const unsure: VerifiedFinding = { ...cards, confidence: "low" };
    const unchecked: VerifiedFinding = { ...decks, status: "unverified", confidence: null, verifierNote: "The verifier agent failed: timeout" };
    const html = render([users, unsure, unchecked]);

    const closedLines = [...html.matchAll(/<summary><span class="severity">.*<\/summary>/g)].map(([line]) => line);
    expect(closedLines).toHaveLength(2);
    expect(closedLines[0]).toContain('<span class="tag">confidence: low</span>');
    expect(closedLines[0]).not.toContain("not confirmed");
    expect(closedLines[1]).toContain('<span class="tag unconfirmed">not confirmed</span>');
    // The head of the entry says it too, next to the confidence of the first place.
    expect(html).toContain('<span class="tag">confidence: high</span>');
    expect(html).toContain('<span class="tag">3 places</span><span class="tag unconfirmed">1 place not confirmed</span>');
  });

  test("a single finding whose final check failed is marked as not confirmed", () => {
    const html = render([{ ...users, status: "unverified", confidence: null, verifierNote: "The verifier agent failed: timeout" }]);
    expect(html).toContain('<span class="tag unconfirmed">not confirmed</span>');
    expect(html).toContain("The final check failed for this problem, so it is not confirmed.");
    expect(html).not.toContain("place not confirmed");
  });

  test("says nothing about places when every problem is found once", () => {
    const html = render([sqlInjection, users]);

    expect(html).toContain("2 problems found. They are listed below, the most serious first.");
    expect(html).not.toContain("The same problem at");
    expect(html).not.toContain('<details class="other-place');
  });
});
