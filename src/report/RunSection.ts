import type { PhaseUsage } from "../storage/RunUsageRepository";
import { escapeHtml, formatCost, formatCount, formatDuration, plural } from "./html";
import type { ReportData } from "./ReportData";

/** One step of the way from "possible problems" to "problems in the report". */
interface FunnelStep {
  label: string;
  count: number;
  /** What was taken away at this step, e.g. "12 rejected"; empty for the first step. */
  removed: string;
}

/** "About this run": how the report was made, what was filtered out, and what the run took. */
export class RunSection {
  render(data: ReportData): string {
    const { statistics } = data;
    return `<section id="about">
  <h2>About this run</h2>
  <h3>How this report was made</h3>
  <p>Snoop read ${plural(statistics.sourceFiles, "source file")} and found ${plural(statistics.entrypoints, "entrypoint")}.
  An entrypoint is a place where data from outside enters the program, for example an HTTP route or a command.
  For each entrypoint, an AI agent read the code that the entrypoint can reach and looked for bugs and security problems.
  A second agent checked every result against the code, and a third agent took the final decision.</p>
  ${this.renderFunnel(data)}
  <h3>Time and cost</h3>
  ${this.renderUsage(data)}
  <h3>Languages and agents</h3>
  ${this.renderSettings(data)}
  <p class="meta">${plural(statistics.analyzedEntrypoints, "entrypoint")} of ${statistics.entrypoints} analyzed.
  Every step, model question and model answer of this run is stored in the database under run id <code>${escapeHtml(data.runId)}</code>.</p>
</section>`;
  }

  private renderFunnel({ statistics }: ReportData): string {
    const { analyzerFindings, acceptedByCritic, uniqueFindings, reportedFindings } = statistics;
    const steps: FunnelStep[] = [
      { label: "Possible problems reported by the analyzer", count: analyzerFindings, removed: "" },
      { label: "Kept by the critic", count: acceptedByCritic, removed: `${formatCount(analyzerFindings - acceptedByCritic)} rejected` },
      { label: "Left after duplicates were removed", count: uniqueFindings, removed: plural(acceptedByCritic - uniqueFindings, "duplicate") },
      { label: "In this report after the final check", count: reportedFindings, removed: `${formatCount(uniqueFindings - reportedFindings)} rejected` },
    ];
    const largest = Math.max(1, ...steps.map((step) => step.count));
    const rows = steps
      .map(
        ({ label, count, removed }) => `<tr>
      <th scope="row">${label}</th>
      <td class="number"><strong>${formatCount(count)}</strong></td>
      <td class="bar-cell"><span class="bar" style="width: ${Math.round((count / largest) * 100)}%"></span></td>
      <td>${removed}</td>
    </tr>`,
      )
      .join("\n    ");
    return `<div class="table-scroll">
  <table class="funnel">
    <thead><tr><th scope="col">Step</th><th scope="col" class="number">Problems</th><th scope="col"><span class="visually-hidden">Share</span></th><th scope="col">Taken away</th></tr></thead>
    <tbody>
    ${rows}
    </tbody>
  </table>
  </div>`;
  }

  private renderUsage({ usage, generatedAt }: ReportData): string {
    const calls = usage.phases.reduce((sum, phase) => sum + phase.calls, 0);
    const failedCalls = usage.phases.reduce((sum, phase) => sum + phase.failedCalls, 0);
    const promptTokens = usage.phases.reduce((sum, phase) => sum + phase.promptTokens, 0);
    const completionTokens = usage.phases.reduce((sum, phase) => sum + phase.completionTokens, 0);
    // A provider that reports no prices leaves every cost empty; a sum of nothing must not read as "$0".
    // A run that asked no model at all did cost nothing.
    const priced = usage.phases.filter((phase) => phase.costUsd !== null);
    const cost = priced.length > 0 || calls === 0 ? formatCost(priced.reduce((sum, phase) => sum + (phase.costUsd ?? 0), 0)) : "not reported by the provider";

    // A phase that started before the phase above it had ended worked at the same time.
    const alongsideOf = (index: number) => (index > 0 && usage.phases[index].startedAt < usage.phases[index - 1].finishedAt ? usage.phases[index - 1] : null);

    const rows = usage.phases
      .map((phase, index) => {
        const previous = alongsideOf(index);
        const alongside = previous ? `<span class="sub">at the same time as ${escapeHtml(previous.phase)}</span>` : "";
        return `<tr>
      <th scope="row">${escapeHtml(phase.phase)}${alongside}</th>
      <td class="number">${formatDuration(phase.finishedAt.getTime() - phase.startedAt.getTime())}</td>
      <td class="number">${phase.calls > 0 ? formatCount(phase.calls) : "&ndash;"}</td>
      <td class="number">${phase.calls > 0 ? formatCount(phase.promptTokens) : "&ndash;"}</td>
      <td class="number">${phase.calls > 0 ? formatCount(phase.completionTokens) : "&ndash;"}</td>
      <td class="number">${this.costOf(phase)}</td>
    </tr>`;
      })
      .join("\n    ");

    const notes: string[] = [];
    if (usage.phases.some((phase) => phase.calls === 0)) notes.push("A dash means that the phase did not ask a model in this run.");
    if (usage.phases.some((_, index) => alongsideOf(index) !== null)) {
      notes.push("Phases that work at the same time share the clock, so the times add up to more than the run time.");
    }

    return `<dl class="stats">
    <div><dt>Run time</dt><dd>${formatDuration(generatedAt.getTime() - usage.startedAt.getTime())}</dd></div>
    <div><dt>Cost</dt><dd>${cost}</dd></div>
    <div><dt>Model calls</dt><dd>${formatCount(calls)}${failedCalls > 0 ? ` <span class="sub">${formatCount(failedCalls)} failed</span>` : ""}</dd></div>
    <div><dt>Tokens</dt><dd>${formatCount(promptTokens)} in <span class="sub">${formatCount(completionTokens)} out</span></dd></div>
  </dl>
  <div class="table-scroll">
  <table>
    <thead><tr><th scope="col">Phase</th><th scope="col" class="number">Time</th><th scope="col" class="number">Model calls</th><th scope="col" class="number">Tokens in</th><th scope="col" class="number">Tokens out</th><th scope="col" class="number">Cost</th></tr></thead>
    <tbody>
    ${rows}
    </tbody>
  </table>
  </div>
  ${notes.length > 0 ? `<p class="meta">${notes.join(" ")}</p>` : ""}`;
  }

  private costOf({ calls, costUsd }: PhaseUsage): string {
    if (calls === 0) return "&ndash;";
    return costUsd === null ? "not reported" : formatCost(costUsd);
  }

  private renderSettings(data: ReportData): string {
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

    return `<div class="columns">
    <div class="table-scroll">
    <table>
      <thead><tr><th scope="col">Language</th><th scope="col">Files</th><th scope="col">Share</th><th scope="col">Entrypoints found by</th></tr></thead>
      <tbody>
      ${languages}
      </tbody>
    </table>
    </div>
    <div class="table-scroll">
    <table>
      <thead><tr><th scope="col">Agent</th><th scope="col">Model</th><th scope="col">Effort</th></tr></thead>
      <tbody>
      ${agents}
      </tbody>
    </table>
    </div>
  </div>`;
  }
}
