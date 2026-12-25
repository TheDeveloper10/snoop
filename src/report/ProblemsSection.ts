import { familyOf, type FindingFamily } from "../domain/FindingGroup";
import type { CodeExcerpt } from "./CodeExcerpt";
import { escapeHtml, plural } from "./html";
import type { ReportData, ReportedFinding } from "./ReportData";
import { bandOf, SEVERITY_BANDS, type SeverityBand } from "./Severity";

/** What the final check said about a finding, as a filter value and as text. */
interface CheckResult {
  value: string;
  label: string;
  /** Second, smaller line in the list; empty when there is nothing to add. */
  detail: string;
}

/** A finding with everything the list needs to show and filter it. */
interface Problem {
  /** 1 for the most serious problem. Used in headings, links and element ids. */
  position: number;
  reported: ReportedFinding;
  band: SeverityBand;
  family: FindingFamily;
  folder: string;
  check: CheckResult;
}

interface FacetOption {
  value: string;
  label: string;
  count: number;
  /** Severity bands show their colour beside the label. */
  cssClass?: string;
}

/** One way to filter the list. `name` is also the `data-` attribute of a row that holds its value. */
interface Facet {
  name: string;
  title: string;
  options: FacetOption[];
}

/** The reader's own mark on a problem. It lives in the browser, so its counts are filled in by the page's script. */
const NOTES = [
  { value: "open", label: "To check" },
  { value: "checked", label: "Checked" },
  { value: "wrong", label: "Not a problem" },
];

function kindLabel(kind: "bug" | "vulnerability"): string {
  return kind === "vulnerability" ? "Security vulnerability" : "Bug";
}

function checkOf({ status, confidence }: ReportedFinding): CheckResult {
  if (status === "unverified") return { value: "unverified", label: "Not confirmed", detail: "the final check failed" };
  if (!confidence) return { value: "confirmed", label: "Confirmed", detail: "" };
  return { value: `confirmed-${confidence}`, label: "Confirmed", detail: `${confidence} confidence` };
}

/** "src/api/users.ts:12-14"; only the file when the line is unknown. */
function placeOf({ finding }: ReportedFinding): string {
  const { file, startLine, endLine } = finding.location;
  if (startLine === null) return file;
  return endLine !== null && endLine !== startLine ? `${file}:${startLine}-${endLine}` : `${file}:${startLine}`;
}

/** The folders a file is in, from the top. Models sometimes write a path with backslashes. */
function foldersOf(file: string): string[] {
  return file.replaceAll("\\", "/").split("/").slice(0, -1);
}

/**
 * Sorts the files of the problems into folders for the filter. A folder that holds more than half
 * of them says little, so it is split into its subfolders: with nearly everything under "src", the
 * folders are "src/api", "src/store" and so on, and one file somewhere else does not change that.
 */
function folderNamer(files: string[]): (file: string) => string {
  const filesUnder = new Map<string, number>();
  for (const file of files) {
    const folders = foldersOf(file);
    for (let depth = 1; depth <= folders.length; depth++) {
      const folder = folders.slice(0, depth).join("/");
      filesUnder.set(folder, (filesUnder.get(folder) ?? 0) + 1);
    }
  }
  return (file) => {
    const folders = foldersOf(file);
    let depth = 1;
    while (depth < folders.length && (filesUnder.get(folders.slice(0, depth).join("/")) ?? 0) > files.length / 2) depth++;
    return folders.slice(0, depth).join("/") || "(top folder)";
  };
}

/** The values of one property over all problems, the most frequent first. */
function countedOptions(problems: Problem[], optionOf: (problem: Problem) => { value: string; label: string }): FacetOption[] {
  const options = new Map<string, FacetOption>();
  for (const problem of problems) {
    const { value, label } = optionOf(problem);
    const option = options.get(value) ?? { value, label, count: 0 };
    option.count++;
    options.set(value, option);
  }
  return [...options.values()].sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
}

/**
 * The list of problems: filters, one table row per problem and one sheet with every detail of it.
 *
 * Without script (and on paper) this is a document: the table, then all sheets. The page's script
 * turns it into a workbench: the filters work, and on a wide screen one sheet is shown beside the table.
 */
export class ProblemsSection {
  render(data: ReportData): string {
    if (data.findings.length === 0) {
      return `<section id="problems"><h2>Problems</h2><p>Nothing to show.</p></section>`;
    }
    const folderOf = folderNamer(data.findings.map(({ finding }) => finding.location.file));
    const problems = data.findings.map(
      (reported, index): Problem => ({
        position: index + 1,
        reported,
        band: bandOf(reported.finding.severity),
        family: familyOf(reported.finding.group),
        folder: folderOf(reported.finding.location.file),
        check: checkOf(reported),
      }),
    );

    return `<section id="problems">
  <h2>Problems</h2>
  <div class="bench">
    <nav class="filters js-only" aria-label="Filters">
${this.facetsOf(problems).map((facet) => this.renderFacet(facet)).join("\n")}
    </nav>
    <div class="list">
      <div class="toolbar js-only">
        <label class="search">Search in all text of the problems
          <input type="search" id="search" placeholder="for example: sql or handler.go" autocomplete="off">
        </label>
        <p class="shown" aria-live="polite"><strong id="shown-count">${problems.length}</strong> of ${problems.length} shown, the most serious first</p>
        <button type="button" id="clear-filters" hidden>Remove filters</button>
      </div>
      <div class="table-scroll">
        <table class="problems">
          <thead><tr><th scope="col">Severity</th><th scope="col">Problem</th><th scope="col">Group</th><th scope="col">Final check</th></tr></thead>
          <tbody>
${problems.map((problem) => this.renderRow(problem)).join("\n")}
          </tbody>
        </table>
      </div>
      <p class="meta" id="no-match" hidden>No problem fits these filters.</p>
      <p class="meta keys js-only">With a keyboard: the up and down arrows move through the list, Enter opens a problem, and Esc goes back to the list.</p>
    </div>
    <div class="details" id="details" role="region" aria-label="The problems in detail">
${problems.map((problem) => this.renderSheet(problem, data)).join("\n")}
    </div>
  </div>
</section>`;
  }

  /** A filter with a single value cannot narrow anything down, so it is left out. */
  private facetsOf(problems: Problem[]): Facet[] {
    const severity: Facet = {
      name: "band",
      title: "Severity",
      options: SEVERITY_BANDS.map((band) => ({
        value: band.cssClass,
        label: band.label,
        cssClass: band.cssClass,
        count: problems.filter((problem) => problem.band === band).length,
      })),
    };
    const note: Facet = {
      name: "note",
      title: "Your note",
      options: NOTES.map(({ value, label }) => ({ value, label, count: value === "open" ? problems.length : 0 })),
    };
    const optional: Facet[] = [
      { name: "kind", title: "Kind", options: countedOptions(problems, ({ reported }) => ({ value: reported.finding.kind, label: kindLabel(reported.finding.kind) })) },
      { name: "family", title: "Family", options: countedOptions(problems, ({ family }) => ({ value: family, label: family })) },
      { name: "group", title: "Group", options: countedOptions(problems, ({ reported }) => ({ value: reported.finding.group, label: reported.finding.group })) },
      { name: "folder", title: "Folder", options: countedOptions(problems, ({ folder }) => ({ value: folder, label: folder })) },
      {
        name: "check",
        title: "Final check",
        options: countedOptions(problems, ({ check }) => ({ value: check.value, label: check.detail && check.value !== "unverified" ? `${check.label}, ${check.detail}` : check.label })),
      },
    ];
    return [severity, note, ...optional.filter((facet) => facet.options.length > 1)];
  }

  private renderFacet({ name, title, options }: Facet): string {
    const buttons = options
      .map(({ value, label, count, cssClass }) => {
        const dot = cssClass ? `<span class="dot ${cssClass}" aria-hidden="true"></span>` : "";
        return `          <button type="button" data-facet="${name}" data-value="${escapeHtml(value)}" aria-pressed="false">${dot}<span class="name">${escapeHtml(label)}</span> <span class="count">${count}</span></button>`;
      })
      .join("\n");
    return `      <div class="facet">
        <h3>${title}</h3>
        <div class="options">
${buttons}
        </div>
      </div>`;
  }

  private renderRow({ position, reported, band, family, folder, check }: Problem): string {
    const { finding } = reported;
    return `            <tr data-problem="${position}" data-key="${escapeHtml(reported.identity)}" data-band="${band.cssClass}" data-kind="${finding.kind}" data-family="${escapeHtml(family)}" data-group="${escapeHtml(finding.group)}" data-folder="${escapeHtml(folder)}" data-check="${check.value}">
              <td class="sev ${band.cssClass}"><strong>${finding.severity}</strong> ${band.label}</td>
              <td><a href="#problem-${position}">${position}. ${escapeHtml(finding.title)}</a> <span class="mark" hidden></span>${this.renderPlace(placeOf(reported))}</td>
              <td>${escapeHtml(finding.group)}</td>
              <td${check.value === "unverified" ? ' class="unverified"' : ""}>${check.label}${check.detail ? `<span class="sub">${check.detail}</span>` : ""}</td>
            </tr>`;
  }

  /** In two parts, so a narrow list can shorten the folder and still show the file name and the line. */
  private renderPlace(place: string): string {
    const fileStart = Math.max(place.lastIndexOf("/"), place.lastIndexOf("\\")) + 1;
    return `<span class="place" title="${escapeHtml(place)}"><span class="dir">${escapeHtml(place.slice(0, fileStart))}</span><span class="file">${escapeHtml(place.slice(fileStart))}</span></span>`;
  }

  private renderSheet({ position, reported, band }: Problem, data: ReportData): string {
    const { finding } = reported;
    const { className, method } = finding.location;
    const owner = [className, method].filter(Boolean).join(".");
    const isVulnerability = finding.kind === "vulnerability";

    const entrypoints = reported.entrypointIds
      .map((id) => data.entrypoints.find((entrypoint) => entrypoint.id === id))
      .filter((entrypoint) => entrypoint !== undefined);
    const entrypointItems = entrypoints
      .map((entrypoint) => `<li><code>${escapeHtml(entrypoint.name)}</code> &mdash; ${escapeHtml(entrypoint.file)}:${entrypoint.line}</li>`)
      .join("");

    const unverifiedWarning =
      reported.status === "unverified"
        ? `<p class="warning">The final check failed for this problem, so it is not confirmed. ${escapeHtml(reported.verifierNote)}</p>`
        : "";
    const confidence = reported.confidence ? `<span class="tag">confidence: ${reported.confidence}</span>` : "";
    const noteButtons = NOTES.map(
      ({ value, label }) => `<button type="button" data-note="${value}" aria-pressed="${value === "open"}">${label}</button>`,
    ).join("");

    return `      <article class="problem ${band.cssClass}" id="problem-${position}" data-key="${escapeHtml(reported.identity)}">
        <p class="tags">
          <span class="severity"><strong>${finding.severity}</strong>/10 ${band.label}</span>
          <span class="tag">${kindLabel(finding.kind).toLowerCase()}</span>
          <span class="tag">${escapeHtml(finding.group)}</span>
          ${confidence}
        </p>
        <h3 tabindex="-1">${position}. ${escapeHtml(finding.title)}</h3>
        ${unverifiedWarning}
        <div class="note-box js-only" role="group" aria-label="Your note for this problem">
          <span class="note-label">Your note, kept in this browser</span>
          ${noteButtons}
        </div>
        <dl>
          <dt>Where</dt>
          <dd><code>${escapeHtml(placeOf(reported))}</code>${owner ? ` in <code>${escapeHtml(owner)}</code>` : ""}</dd>
          ${reported.code ? this.renderCode(reported.code) : ""}
          <dt>What is wrong</dt>
          <dd>${escapeHtml(finding.description)}</dd>
          <dt>${isVulnerability ? "How an attacker can use it" : "How to trigger it"}</dt>
          <dd>${escapeHtml(finding.exploitation)}</dd>
          <dt>How to fix it</dt>
          <dd>${escapeHtml(finding.recommendation)}</dd>
          <dt>Proof in the code</dt>
          <dd>${escapeHtml(finding.evidence)}</dd>
          ${reported.status === "confirmed" ? `<dt>Why the final check confirmed it</dt><dd>${escapeHtml(reported.verifierNote)}</dd>` : ""}
          <dt>Found from ${plural(entrypoints.length, "entrypoint")}</dt>
          <dd class="plain"><ul>${entrypointItems}</ul></dd>
          <dt>Identifier</dt>
          <dd><code>${escapeHtml(reported.identity)}</code></dd>
        </dl>
      </article>`;
  }

  /** The lines are written without line breaks between them: inside <pre> a line break would show as an empty line. */
  private renderCode({ lines, cutBeforeLine }: CodeExcerpt): string {
    const code = lines
      .map(({ number, text, marked }) => `<span class="line${marked ? " marked" : ""}"><span class="no">${number}</span>${escapeHtml(text)}</span>`)
      .join("");
    const cut = cutBeforeLine === null ? "" : ` The faulty code goes on to line ${cutBeforeLine}.`;
    return `<dt>The code at this place</dt>
          <dd class="plain"><pre class="code"><code>${code}</code></pre><p class="meta">The agents pointed at the marked lines.${cut}</p></dd>`;
  }
}
