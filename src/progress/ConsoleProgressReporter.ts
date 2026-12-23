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

/**
 * Prints the progress of a run.
 *
 * Finished things are printed as normal lines. What is going on right now (items done,
 * agents running and waiting) is one status line that is redrawn in place on a real terminal,
 * and printed every few seconds when the output goes to a file or a CI log.
 */
export class ConsoleProgressReporter implements RunEventListener {
  private phaseLabel = "";
  private work: { unit: string; done: number; failed: number; total: number } | null = null;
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
      case "phase-started":
        this.phaseLabel = `[${event.position}/${event.totalPhases}] ${event.phase}`;
        this.work = null;
        this.printLine(`${this.phaseLabel} ...`);
        break;
      case "step":
        this.printLine(`      ${event.message}`);
        break;
      case "work-progress":
        this.work = { unit: event.unit, done: event.done, failed: event.failed, total: event.total };
        this.showStatus();
        break;
      case "agent-started":
      case "agent-finished":
        this.pool = event.pool;
        this.showStatus();
        break;
      case "phase-finished":
        this.printLine(`${this.phaseLabel} done in ${formatDuration(event.durationMs)} - ${event.summary}`);
        break;
      case "phase-failed":
        this.printLine(`${this.phaseLabel} FAILED - ${event.error}`);
        break;
      case "run-finished": {
        const { calls, failedCalls, promptTokens, completionTokens, costUsd } = event.usage;
        this.printLine(`Run finished in ${formatDuration(event.durationMs)}.`);
        this.printLine(
          `  model calls: ${calls} (${failedCalls} failed) | tokens: ${promptTokens} in, ${completionTokens} out | cost: $${costUsd.toFixed(4)}`,
        );
        break;
      }
      case "run-failed":
        this.printLine(`Run failed: ${event.error}`);
        break;
    }
  }

  private statusText(): string {
    const parts = [this.phaseLabel];
    if (this.work) {
      parts.push(`${this.work.done}/${this.work.total} ${this.work.unit} done`);
      if (this.work.failed > 0) parts.push(`${this.work.failed} failed`);
    }
    parts.push(`${this.pool.running} agents running`, `${this.pool.queued} queued`);
    return parts.join(" | ");
  }

  private showStatus(): void {
    if (this.terminal.isInteractive) {
      this.terminal.write(CLEAR_LINE + this.statusText());
      this.statusLineIsShown = true;
      return;
    }
    const now = Date.now();
    const workIsComplete = this.work !== null && this.work.done + this.work.failed === this.work.total && this.pool.running === 0;
    if (workIsComplete || now - this.lastPlainProgressAt >= PLAIN_PROGRESS_INTERVAL_MS) {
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
