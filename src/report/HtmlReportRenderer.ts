import { FINDING_FAMILIES, familyOf } from "../domain/FindingGroup";
import type { NotAnalyzedEntrypoint } from "../phases/ContextCollectionPhase";
import { escapeHtml, plural } from "./html";
import { ProblemsSection } from "./ProblemsSection";
import type { ReportData, ReportedFinding } from "./ReportData";
import { REPORT_SCRIPT } from "./reportScript";
import { REPORT_STYLES } from "./reportStyles";
import { RunSection } from "./RunSection";
import { bandOf, SEVERITY_BANDS } from "./Severity";

/**
 * Turns the result of a run into one self-contained HTML page.
 * All fixed text is written in simple English (level B1-B2).
 *
 * The page is complete without script: it reads from top to bottom and prints as a document.
 * The script only adds comfort on a screen (filters, search, one problem beside the list, notes).
 */
export class HtmlReportRenderer {
  private readonly problems = new ProblemsSection();
  private readonly runDetails = new RunSection();

  render(data: ReportData): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Snoop report - ${escapeHtml(data.targets.map((target) => target.label).join(", "))}</title>
<style>${REPORT_STYLES}</style>
<script>document.documentElement.className = "js";</script>
</head>
<body data-run="${escapeHtml(data.runId)}">
${this.renderHeader(data)}
<main>
${this.renderSummary(data)}
${this.problems.render(data)}
${this.renderNotAnalyzed(data.notAnalyzed)}
${this.runDetails.render(data)}
</main>
<script>${REPORT_SCRIPT}</script>
</body>
</html>
`;
  }

  private renderHeader(data: ReportData): string {
    const targets = data.targets.map((target) => `<code>${escapeHtml(target.directory)}</code>`).join(", ");
    const created = data.generatedAt.toISOString().slice(0, 16).replace("T", " ");
    const { statistics } = data;
    return `<header class="top">
  <div>
    <h1>Code analysis report</h1>
    <p class="meta">Analyzed: ${targets} &middot; run <code>${escapeHtml(data.runId)}</code> &middot; created on ${escapeHtml(created)} UTC</p>
  </div>
  <ul class="facts">
    <li><strong>${data.findings.length}</strong> ${data.findings.length === 1 ? "problem" : "problems"}</li>
    <li><strong>${statistics.analyzedEntrypoints}</strong> of ${statistics.entrypoints} entrypoints analyzed</li>
    <li><strong>${data.languages.length}</strong> ${data.languages.length === 1 ? "language" : "languages"}</li>
    <li><a href="#about">About this run</a></li>
  </ul>
</header>`;
  }

  private renderSummary(data: ReportData): string {
    const countIn = (cssClass: string) => data.findings.filter((finding) => bandOf(finding.finding.severity).cssClass === cssClass).length;
    const tiles = SEVERITY_BANDS.map(
      ({ label, cssClass }) =>
        `<a class="tile ${cssClass}" href="#problems" data-pick-facet="band" data-pick-value="${cssClass}"><span class="count">${countIn(cssClass)}</span><span class="label">${label}</span></a>`,
    ).join("\n      ");
    // The same numbers as the tiles, as one bar: how much of the whole each band is.
    const spread = SEVERITY_BANDS.filter(({ cssClass }) => countIn(cssClass) > 0)
      .map(({ cssClass }) => `<span class="${cssClass}" style="flex-grow: ${countIn(cssClass)}"></span>`)
      .join("");

    const unverified = data.findings.filter((finding) => finding.status === "unverified").length;
    const warnings = [
      unverified > 0
        ? `<p class="warning">The final check failed for ${plural(unverified, "problem")}, so ${unverified === 1 ? "it is" : "they are"} not confirmed.</p>`
        : "",
      data.notAnalyzed.length > 0
        ? `<p class="warning">${plural(data.notAnalyzed.length, "entrypoint")} could not be analyzed. See <a href="#not-analyzed">the list</a> below the problems.</p>`
        : "",
    ].join("");

    return `<section class="summary">
  <div class="panel">
    <h2>The short answer</h2>
    <p class="lead">${this.verdictOf(data)}</p>
    <div class="tiles">
      ${tiles}
    </div>
    <div class="spread" aria-hidden="true">${spread}</div>
    ${warnings}
    <p class="note">AI agents can be wrong. Check each problem in the code before you change anything.
    A report with no problems does not prove that the code is safe.</p>
  </div>
  ${this.renderFamilies(data.findings)}
</section>`;
  }

  private verdictOf({ findings, problems }: ReportData): string {
    if (findings.length === 0) return "No problems were confirmed.";
    const found = `${plural(findings.length, "problem")} found.`;
    const serious = findings.filter((finding) => finding.finding.severity >= 7).length;
    // The numbers of the summary count every place. The list has fewer rows when a problem was found at several places.
    const entries =
      problems.length === findings.length
        ? ""
        : ` A problem that is the same at several places is shown once with all its places, so the list below has ${plural(problems.length, "entry", "entries")}.`;
    if (serious === 0) return `${found} None is critical or high.${entries}`;
    if (serious === findings.length) return `${found} ${serious === 1 ? "It is" : "All of them are"} critical or high.${entries}`;
    return `${found} ${serious} of them ${serious === 1 ? "is" : "are"} critical or high: start with ${serious === 1 ? "that one" : "those"}.${entries}`;
  }

  /** The problems by family, the family with the most serious problem first. */
  private renderFamilies(findings: ReportedFinding[]): string {
    if (findings.length === 0) return "";
    const rows = FINDING_FAMILIES.map((family) => {
      const members = findings.filter((finding) => familyOf(finding.finding.group) === family);
      const groups = new Map<string, number>();
      for (const { finding } of members) groups.set(finding.group, (groups.get(finding.group) ?? 0) + 1);
      return { family, count: members.length, worst: Math.max(0, ...members.map((finding) => finding.finding.severity)), groups };
    })
      .filter(({ count }) => count > 0)
      .sort((left, right) => right.worst - left.worst || right.count - left.count)
      .map(({ family, count, worst, groups }) => {
        const band = bandOf(worst);
        const groupList = [...groups]
          .sort(([, left], [, right]) => right - left)
          .map(([group, groupCount]) => `${escapeHtml(group)}${groupCount > 1 ? ` (${groupCount})` : ""}`)
          .join(", ");
        return `<tr>
        <th scope="row"><a href="#problems" data-pick-facet="family" data-pick-value="${escapeHtml(family)}">${escapeHtml(family)}</a></th>
        <td class="number">${count}</td>
        <td class="sev ${band.cssClass}"><strong>${worst}</strong> ${band.label}</td>
        <td>${groupList}</td>
      </tr>`;
      })
      .join("\n      ");

    return `<div class="panel">
    <h2>What to fix first</h2>
    <p class="meta">The problems by family. The family with the most serious problem comes first.</p>
    <div class="table-scroll">
    <table>
      <thead><tr><th scope="col">Family</th><th scope="col" class="number">Problems</th><th scope="col">Most serious</th><th scope="col">Groups</th></tr></thead>
      <tbody>
      ${rows}
      </tbody>
    </table>
    </div>
  </div>`;
  }

  private renderNotAnalyzed(notAnalyzed: NotAnalyzedEntrypoint[]): string {
    if (notAnalyzed.length === 0) return "";
    const rows = notAnalyzed
      .map(
        ({ entrypoint, reason }) => `<tr>
      <td><code>${escapeHtml(entrypoint.name)}</code></td>
      <td><code>${escapeHtml(entrypoint.file)}:${entrypoint.line}</code></td>
      <td>${escapeHtml(reason)}</td>
    </tr>`,
      )
      .join("\n    ");
    return `<section id="not-analyzed">
  <h2>Entrypoints that were not analyzed</h2>
  <p>These entrypoints were found but not checked. Problems in their code are not in this report.</p>
  <div class="table-scroll">
  <table>
    <thead><tr><th scope="col">Entrypoint</th><th scope="col">Place</th><th scope="col">Reason</th></tr></thead>
    <tbody>
    ${rows}
    </tbody>
  </table>
  </div>
</section>`;
  }
}
