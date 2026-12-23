import type { AgentPoolStatus, RunEvent, RunEventListener } from "./RunEvent";

/** The part of a terminal the reporter needs. Tests pass a fake one. */
export interface Terminal {
  isInteractive: boolean;
  write(text: string): void;
}

export const standardTerminal: Terminal = {
  isInteractive: Boolean(process.stdout.isTTY),
  write: (text) => void process.stdout.write(text),
};

const CLEAR_LINE = "\r\x1b[2K";
const PLAIN_PROGRESS_INTERVAL_MS = 2000;

function formatDuration(milliseconds: number): string {
  if (milliseconds < 1000) return `${milliseconds}ms`;
  const seconds = milliseconds / 1000;
  return seconds < 60 ? `${seconds.toFixed(1)}s` : `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

/** A phase that is running right now. */
interface ActivePhase {
  /** For example "[4/8] Analyzer". */
  label: string;
  work: { unit: string; done: number; failed: number; total: number } | null;
}

/**
 * Prints the progress of a run.
 *
 * Finished things are printed as normal lines. What is going on right now (items done per
 * running phase, agents running and waiting) is one status line that is redrawn in place on
 * a real terminal, and printed every few seconds when the output goes to a file or a CI log.
 */
export class ConsoleProgressReporter implements RunEventListener {
  /** By phase name. Usually one phase; two when a phase works alongside the one before it. */
  private readonly activePhases = new Map<string, ActivePhase>();
  private pool: AgentPoolStatus = { running: 0, queued: 0 };
  private statusLineIsShown = false;
  private lastPlainProgressAt = 0;

  constructor(private readonly terminal: Terminal = standardTerminal) {}

  handle(event: RunEvent): void {
    switch (event.type) {
      case "run-started":
        this.printLine(`snoop run ${event.runId}`);
        this.printLine(`  targets:  ${event.targets.join(", ")}`);
        this.printLine(`  database: ${event.databasePath}`);
        break;
      case "phase-started": {
        const label = `[${event.position}/${event.totalPhases}] ${event.phase}`;
        this.activePhases.set(event.phase, { label, work: null });
        const note = event.alongside ? ` (takes each result of ${event.alongside} as soon as it is ready)` : "";
        this.printLine(`${label} ...${note}`);
        break;
      }
      case "step":
        this.printLine(`      ${event.message}`);
        break;
      case "work-progress": {
        const phase = this.activePhases.get(event.phase);
        if (phase) phase.work = { unit: event.unit, done: event.done, failed: event.failed, total: event.total };
        this.showStatus();
        break;
      }
      case "agent-started":
      case "agent-finished":
        this.pool = event.pool;
        this.showStatus();
        break;
      case "phase-finished":
        this.printLine(`${this.closePhase(event)} done in ${formatDuration(event.durationMs)} - ${event.summary}`);
        break;
      case "phase-failed":
        this.printLine(`${this.closePhase(event)} FAILED - ${event.error}`);
        break;
      case "run-finished": {
        const { calls, failedCalls, promptTokens, completionTokens, costUsd } = event.usage;
        this.printLine(`Run finished in ${formatDuration(event.durationMs)}.`);
        const cost = costUsd === null ? "not reported by the provider" : `$${costUsd.toFixed(4)}`;
        this.printLine(`  model calls: ${calls} (${failedCalls} failed) | tokens: ${promptTokens} in, ${completionTokens} out | cost: ${cost}`);
        break;
      }
      case "run-failed":
        this.printLine(`Run failed: ${event.error}`);
        break;
    }
  }

  /** Takes the phase off the status line and returns its label. */
  private closePhase(event: { phase: string; position: number; totalPhases: number }): string {
    this.activePhases.delete(event.phase);
    return `[${event.position}/${event.totalPhases}] ${event.phase}`;
  }

  /** For example "[4/8] Analyzer | 5/12 entrypoints done | [5/8] Critic | 2/4 entrypoints done | 8 agents running | 3 queued". */
  private statusText(): string {
    const parts: string[] = [];
    for (const { label, work } of this.activePhases.values()) {
      parts.push(label);
      if (!work) continue;
      // A phase that starts early has nothing to count until the first result reaches it.
      parts.push(work.total === 0 ? `waiting for ${work.unit}` : `${work.done}/${work.total} ${work.unit} done`);
      if (work.failed > 0) parts.push(`${work.failed} failed`);
    }
    parts.push(`${this.pool.running} agents running`, `${this.pool.queued} queued`);
    return parts.join(" | ");
  }

  private allWorkIsComplete(): boolean {
    const works = [...this.activePhases.values()].map((phase) => phase.work);
    return this.pool.running === 0 && works.length > 0 && works.every((work) => work !== null && work.done + work.failed === work.total);
  }

  private showStatus(): void {
    if (this.activePhases.size === 0) return;
    if (this.terminal.isInteractive) {
      this.terminal.write(CLEAR_LINE + this.statusText());
      this.statusLineIsShown = true;
      return;
    }
    const now = Date.now();
    if (this.allWorkIsComplete() || now - this.lastPlainProgressAt >= PLAIN_PROGRESS_INTERVAL_MS) {
      this.lastPlainProgressAt = now;
      this.terminal.write(`      ${this.statusText()}\n`);
    }
  }

  private printLine(line: string): void {
    if (this.statusLineIsShown) {
      this.terminal.write(CLEAR_LINE);
      this.statusLineIsShown = false;
    }
    this.terminal.write(`${line}\n`);
  }
}
