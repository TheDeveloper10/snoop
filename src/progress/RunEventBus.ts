import type { RunEvent, RunEventListener } from "./RunEvent";

/** Delivers every run event to everyone who listens (console, database, ...). */
export class RunEventBus {
  private readonly listeners: RunEventListener[] = [];

  subscribe(listener: RunEventListener): void {
    this.listeners.push(listener);
  }

  publish(event: RunEvent): void {
    for (const listener of this.listeners) listener.handle(event);
  }
}
