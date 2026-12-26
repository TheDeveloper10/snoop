/**
 * Splits items into sets of items that belong together, directly or through other items:
 * when A belongs with B and B with C, all three are one set, also when A and C alone would not match.
 *
 * The sets, and the items inside a set, keep the order of `items`.
 */
export function joinConnected<TItem>(items: TItem[], belongTogether: (first: TItem, second: TItem) => boolean): TItem[][] {
  // setOf[i] is the number of the set that item i is in.
  const setOf = items.map((_, index) => index);
  for (let later = 1; later < items.length; later++) {
    for (let earlier = 0; earlier < later; earlier++) {
      if (setOf[earlier] === setOf[later]) continue;
      if (!belongTogether(items[earlier], items[later])) continue;
      const absorbed = setOf[later];
      for (let index = 0; index < setOf.length; index++) if (setOf[index] === absorbed) setOf[index] = setOf[earlier];
    }
  }

  // A Map keeps the order in which its keys were added, so the sets come out in the order of their first item.
  const sets = new Map<number, TItem[]>();
  items.forEach((item, index) => sets.set(setOf[index], [...(sets.get(setOf[index]) ?? []), item]));
  return [...sets.values()];
}
