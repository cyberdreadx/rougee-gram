/** One row on the Activity page: the same thing done to the same post by one or more people. */
export interface NotifGroup<T> {
  key: string;
  /** Newest first; one entry per person. */
  items: T[];
}

/**
 * Put likes (or reposts) of the same post into one row, at the place of the
 * newest. `keyOf` returns undefined for rows that stay on their own.
 */
export function groupNotifs<T>(list: T[], idOf: (n: T) => string, keyOf: (n: T) => string | undefined, personOf: (n: T) => string): NotifGroup<T>[] {
  const out: NotifGroup<T>[] = [];
  const byKey = new Map<string, NotifGroup<T>>();
  for (const n of list) {
    const key = keyOf(n);
    const group = key && byKey.get(key);
    if (group) {
      if (!group.items.some((x) => personOf(x) === personOf(n))) group.items.push(n);
      continue;
    }
    const made = { key: key ?? idOf(n), items: [n] };
    if (key) byKey.set(key, made);
    out.push(made);
  }
  return out;
}

/** "Ana", "Ana and Ben", "Ana and 3 others". */
export function peopleText(names: string[]): { first: string; rest: string } {
  const [first, second] = names;
  if (names.length < 2) return { first, rest: "" };
  return { first, rest: names.length === 2 ? ` and ${second}` : ` and ${names.length - 1} others` };
}
