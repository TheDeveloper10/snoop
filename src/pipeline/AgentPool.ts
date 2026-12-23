import type { AgentPoolStatus } from "../progress/RunEvent";
import type { RunEventBus } from "../progress/RunEventBus";

/**
 * Limits how many agents talk to a model at the same time, across the whole run.
 * Phases can start as much work as they like; every agent waits here for a free slot.
 */
export class AgentPool {
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly maxConcurrentAgents: number,
    private readonly events: RunEventBus,
  ) {}

  get status(): AgentPoolStatus {
    return { running: this.running, queued: this.waiting.length };
  }

  async run<TResult>(agent: string, subject: string, task: () => Promise<TResult>): Promise<TResult> {
    await this.takeSlot();
    const startedAt = Date.now();
    this.events.publish({ type: "agent-started", agent, subject, pool: this.status });

    let succeeded = false;
    try {
      const result = await task();
      succeeded = true;
      return result;
    } finally {
      this.giveSlotBack();
      this.events.publish({
        type: "agent-finished", agent, subject, succeeded, durationMs: Date.now() - startedAt, pool: this.status,
      });
    }
  }

  private takeSlot(): Promise<void> {
    if (this.running < this.maxConcurrentAgents) {
      this.running++;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  private giveSlotBack(): void {
    const next = this.waiting.shift();
    if (next) next(); // the slot goes straight to the next agent in line
    else this.running--;
  }
}
