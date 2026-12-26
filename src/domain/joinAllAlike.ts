/**
 * Splits items into sets in which every item belongs together with every other item of its set.
 *
 * Stricter than `joinConnected`: A and C are not joined through B when A and C alone do not match.
 * Each item goes into the first set it fits, so the result depends on the order of `items`:
 * give them in a fixed order. The sets, and the items inside a set, keep that order.
 */
export function joinAllAlike<TItem>(items: TItem[], belongTogether: (first: TItem, second: TItem) => boolean): TItem[][] {
  const sets: TItem[][] = [];
  for (const item of items) {
    const fitting = sets.find((set) => set.every((member) => belongTogether(member, item)));
    if (fitting) fitting.push(item);
    else sets.push([item]);
  }
  return sets;
}
