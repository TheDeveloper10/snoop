import type { WorkTracker } from "./RunContext";

export type Settled<TItem, TResult> =
  | { item: TItem; succeeded: true; result: TResult }
  | { item: TItem; succeeded: false; error: string };

/** Runs the task for one item. A failure is returned, not thrown, and counted in the progress. */
export async function settle<TItem, TResult>(
  item: TItem,
  work: WorkTracker,
  task: (item: TItem) => Promise<TResult>,
): Promise<Settled<TItem, TResult>> {
  try {
    const result = await task(item);
    work.itemSucceeded();
    return { item, succeeded: true, result };
  } catch (error) {
    work.itemFailed();
    return { item, succeeded: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Starts the task for every item at once and waits for all of them.
 * (Agents queue in the AgentPool, so "at once" never means more model calls than allowed.)
 * One failing item never stops the others.
 */
export function settleAll<TItem, TResult>(
  items: TItem[],
  work: WorkTracker,
  task: (item: TItem) => Promise<TResult>,
): Promise<Array<Settled<TItem, TResult>>> {
  return Promise.all(items.map((item) => settle(item, work, task)));
}
