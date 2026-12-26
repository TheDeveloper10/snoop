import type { VerifiedFinding } from "../domain/Finding";
import type { NotAnalyzedEntrypoint } from "../phases/ContextCollectionPhase";
import type { ReportData, ReportedProblem } from "./ReportData";
import { REPORT_STYLES } from "./reportStyles";

interface SeverityBand {
  label: string;
  cssClass: string;
  from: number;
}

/** Highest band first. */
const SEVERITY_BANDS: SeverityBand[] = [
  { label: "Critical", cssClass: "critical", from: 9 },
  { label: "High", cssClass: "high", from: 7 },
  { label: "Medium", cssClass: "medium", from: 5 },
  { label: "Low", cssClass: "low", from: 3 },
  { label: "Minimal", cssClass: "minimal", from: 1 },
];

function bandOf(severity: number): SeverityBand {
  return SEVERITY_BANDS.find((band) => severity >= band.from) ?? SEVERITY_BANDS[SEVERITY_BANDS.length - 1];
}

/** Model output and file names end up in the page, so every value is escaped. */
function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/**
 * Turns the result of a run into one self-contained HTML page.
 * All fixed text is written in simple English (level B1-B2).
 */
export class HtmlReportRenderer {
  render(data: ReportData): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Snoop report - ${escapeHtml(data.targets.map((target) => target.label).join(", "))}</title>
<style>${REPORT_STYLES}</style>
</head>
<body>
<main>
${this.renderHeader(data)}
${this.renderSummary(data)}
${this.renderFindings(data)}
${this.renderNotAnalyzed(data.notAnalyzed)}
${this.renderRunDetails(data)}
</main>
</body>
</html>
`;
  }

  private renderHeader(data: ReportData): string {
    const targets = data.targets.map((target) => `<code>${escapeHtml(target.directory)}</code>`).join(", ");
    return `<header>
  <h1>Code analysis report</h1>
  <p class="meta">Created on ${escapeHtml(data.generatedAt.toISOString().slice(0, 16).replace("T", " "))} UTC &middot; run <code>${escapeHtml(data.runId)}</code></p>
  <p class="meta">Analyzed: ${targets}</p>
</header>`;
  }

  private renderSummary(data: ReportData): string {
    const tiles = SEVERITY_BANDS.map((band) => {
      const count = data.findings.filter((finding) => bandOf(finding.finding.severity) === band).length;
      return `<div class="tile ${band.cssClass}"><span class="count">${count}</span><span class="label">${band.label}</span></div>`;
    }).join("\n    ");

    const { statistics } = data;
    const verdict =
      data.findings.length === 0
        ? "No problems were confirmed."
        : data.problems.length === data.findings.length
          ? `${plural(data.findings.length, "problem")} found. They are listed below, the most serious first.`
          : `${plural(data.findings.length, "problem")} found. A problem that is the same at several places is shown once with all its places, so the list below has ${plural(data.problems.length, "entry", "entries")}, the most serious first.`;
    const notAnalyzedWarning =
      data.notAnalyzed.length > 0
        ? `<p class="warning">${plural(data.notAnalyzed.length, "entrypoint")} could not be analyzed. See the list at the end of this report.</p>`
        : "";

    return `<section>
  <h2>Summary</h2>
  <p class="lead">${verdict}</p>
  <div class="tiles">
    ${tiles}
  </div>
  ${notAnalyzedWarning}
  <h3>How this report was made</h3>
  <p>Snoop read ${plural(statistics.sourceFiles, "source file")} and found ${plural(statistics.entrypoints, "entrypoint")}.
  An entrypoint is a place where data from outside enters the program, for example an HTTP route or a command.
  For each entrypoint, an AI agent read the code that the entrypoint can reach and looked for bugs and security problems.
  A second agent checked every result against the code, and a third agent took the final decision.</p>
  <ol class="funnel">
    <li><strong>${statistics.analyzerFindings}</strong> possible problems were reported by the analyzer.</li>
    <li><strong>${statistics.acceptedByCritic}</strong> were kept by the critic.</li>
    <li><strong>${statistics.uniqueFindings}</strong> were left after duplicates were removed.</li>
    <li><strong>${statistics.reportedFindings}</strong> are in this report after the final check.</li>
  </ol>
  <p class="note">AI agents can be wrong. Check each problem in the code before you change anything.
  A report with no problems does not prove that the code is safe.</p>
</section>`;
  }

  private renderFindings(data: ReportData): string {
    if (data.findings.length === 0) {
      return `<section><h2>Problems</h2><p>Nothing to show.</p></section>`;
    }
    const cards = data.problems.map((problem, index) => this.renderProblem(problem, index + 1, data)).join("\n");
    return `<section>
  <h2>Problems</h2>
${cards}
</section>`;
  }

  private renderProblem({ finding: verified, otherPlaces }: ReportedProblem, position: number, data: ReportData): string {
    const { finding } = verified;
    const band = bandOf(finding.severity);
    const places = [verified, ...otherPlaces];
    const unconfirmed = places.filter((place) => place.status === "unverified").length;
    // With one place, the tag of that place says it already.
    const placeTags =
      otherPlaces.length > 0
        ? `<span class="tag">${plural(places.length, "place")}</span>` +
          (unconfirmed > 0 ? `<span class="tag unconfirmed">${plural(unconfirmed, "place")} not confirmed</span>` : "")
        : "";

    return `  <article class="finding ${band.cssClass}" id="finding-${position}">
    <div class="finding-head">
      <span class="severity"><strong>${finding.severity}</strong>/10 ${band.label}</span>
      <h3>${position}. ${escapeHtml(finding.title)}</h3>
    </div>
    <p class="tags">
      <span class="tag">${finding.kind === "vulnerability" ? "security vulnerability" : "bug"}</span>
      <span class="tag">${escapeHtml(finding.group)}</span>
      ${this.renderCheckTags(verified)}
      ${placeTags}
    </p>
    ${this.renderDetails(verified, data)}
    ${this.renderOtherPlaces(otherPlaces, data)}
  </article>`;
  }

  /** What the final check said about one finding. Shown wherever the finding is listed, also on a closed place. */
  private renderCheckTags(verified: VerifiedFinding): string {
    const confidence = verified.confidence ? `<span class="tag">confidence: ${verified.confidence}</span>` : "";
    const unconfirmed = verified.status === "unverified" ? `<span class="tag unconfirmed">not confirmed</span>` : "";
    return confidence + unconfirmed;
  }

  /**
   * The other places of a problem, closed at first: the reader has just read the same problem above.
   * What differs per place stays visible on the closed line: severity, confidence, and a failed final check.
   */
  private renderOtherPlaces(otherPlaces: VerifiedFinding[], data: ReportData): string {
    if (otherPlaces.length === 0) return "";
    const places = otherPlaces
      .map((verified) => {
        const { finding } = verified;
        return `<details class="other-place ${bandOf(finding.severity).cssClass}">
        <summary><span class="severity"><strong>${finding.severity}</strong>/10</span><code>${escapeHtml(this.placeOf(verified))}</code> ${escapeHtml(finding.title)} ${this.renderCheckTags(verified)}</summary>
        ${this.renderDetails(verified, data)}
      </details>`;
      })
      .join("\n      ");

    return `<div class="other-places">
      <h4>The same problem at ${plural(otherPlaces.length, "other place")}</h4>
      <p class="meta">Each place went through the final check on its own and has its own severity and confidence. Open a place to read its details.</p>
      ${places}
    </div>`;
  }

  /** "src/api/users.ts:12-20" */
  private placeOf({ finding }: VerifiedFinding): string {
    const { file, startLine, endLine } = finding.location;
    if (startLine === null) return file;
    return endLine !== null && endLine !== startLine ? `${file}:${startLine}-${endLine}` : `${file}:${startLine}`;
  }

  /** Where one finding is, what is wrong and how to fix it. */
  private renderDetails(verified: VerifiedFinding, data: ReportData): string {
    const { finding } = verified;
    const { className, method } = finding.location;
    const owner = [className, method].filter(Boolean).join(".");
    const isVulnerability = finding.kind === "vulnerability";

    const entrypoints = verified.entrypointIds
      .map((id) => data.entrypoints.find((entrypoint) => entrypoint.id === id))
      .filter((entrypoint) => entrypoint !== undefined)
      .map((entrypoint) => `<li><code>${escapeHtml(entrypoint.name)}</code> &mdash; ${escapeHtml(entrypoint.file)}:${entrypoint.line}</li>`)
      .join("");

    const unverifiedWarning =
      verified.status === "unverified"
        ? `<p class="warning">The final check failed for this problem, so it is not confirmed. ${escapeHtml(verified.verifierNote)}</p>`
        : "";

    return `${unverifiedWarning}
    <dl>
      <dt>Where</dt>
      <dd><code>${escapeHtml(this.placeOf(verified))}</code>${owner ? ` in <code>${escapeHtml(owner)}</code>` : ""}</dd>
      <dt>What is wrong</dt>
      <dd>${escapeHtml(finding.description)}</dd>
      <dt>${isVulnerability ? "How an attacker can use it" : "How to trigger it"}</dt>
      <dd>${escapeHtml(finding.exploitation)}</dd>
      <dt>How to fix it</dt>
      <dd>${escapeHtml(finding.recommendation)}</dd>
    </dl>
    <details>
      <summary>More details</summary>
      <dl>
        <dt>Proof in the code</dt>
        <dd>${escapeHtml(finding.evidence)}</dd>
        ${verified.status === "confirmed" ? `<dt>Why the final check confirmed it</dt><dd>${escapeHtml(verified.verifierNote)}</dd>` : ""}
        <dt>Found from</dt>
        <dd><ul>${entrypoints}</ul></dd>
        <dt>Identifier</dt>
        <dd><code>${escapeHtml(verified.identity)}</code></dd>
      </dl>
    </details>`;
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
    return `<section>
  <h2>Entrypoints that were not analyzed</h2>
  <p>These entrypoints were found but not checked. Problems in their code are not in this report.</p>
  <table>
    <thead><tr><th>Entrypoint</th><th>Place</th><th>Reason</th></tr></thead>
    <tbody>
    ${rows}
    </tbody>
  </table>
</section>`;
  }

  private renderRunDetails(data: ReportData): string {
    const languages = data.languages
      .map(
        ({ language, files, percent, hasRules }) =>
          `<tr><td>${escapeHtml(language)}</td><td>${files}</td><td>${percent}%</td><td>${hasRules ? "rules and AI agent" : "AI agent only"}</td></tr>`,
      )
      .join("\n      ");
    const agents = Object.entries(data.agents)
      .map(([agent, settings]) => {
        // Several models: every call of the agent used one of them, picked at random.
        const models = settings.models.map((model) => `<code>${escapeHtml(model)}</code>`).join(" or ");
        return `<tr><td>${escapeHtml(agent)}</td><td>${models}</td><td>${escapeHtml(settings.effort)}</td></tr>`;
      })
      .join("\n      ");

    return `<section>
  <h2>About this run</h2>
  <div class="columns">
    <table>
      <thead><tr><th>Language</th><th>Files</th><th>Share</th><th>Entrypoints found by</th></tr></thead>
      <tbody>
      ${languages}
      </tbody>
    </table>
    <table>
      <thead><tr><th>Agent</th><th>Model</th><th>Effort</th></tr></thead>
      <tbody>
      ${agents}
      </tbody>
    </table>
  </div>
  <p class="meta">${plural(data.statistics.analyzedEntrypoints, "entrypoint")} of ${data.statistics.entrypoints} analyzed.
  Every step, model question and model answer of this run is stored in the database under run id <code>${escapeHtml(data.runId)}</code>.</p>
</section>`;
  }
}
