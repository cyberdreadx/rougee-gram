/** Follower counts noted once a day on this device, to show how they change. */
export interface FollowerDay {
  /** Local date, YYYY-MM-DD. */
  day: string;
  RouGee?: number;
  Bluesky?: number;
  Nostr?: number;
}
type Net = "RouGee" | "Bluesky" | "Nostr";

const KEY = (id: string) => `rougee:follower-history:${id}`;
const MAX_DAYS = 120;
const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function followerHistory(id: string): FollowerDay[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY(id)) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Note today's counts (the latest of the day wins). */
export function noteFollowers(id: string, counts: { name: string; value: number }[]): void {
  if (!id || !counts.length) return;
  const today: FollowerDay = { day: dayOf(new Date()) };
  for (const c of counts) today[c.name as Net] = c.value;
  const days = [...followerHistory(id).filter((d) => d.day !== today.day), today].sort((a, b) => (a.day < b.day ? -1 : 1));
  try {
    localStorage.setItem(KEY(id), JSON.stringify(days.slice(-MAX_DAYS)));
  } catch {
    /* storage full */
  }
}

/**
 * Change per network since `days` ago, or since the first day noted. A network
 * that wasn't counted back then is left out, so joining one isn't "growth".
 */
export function followerChange(history: FollowerDay[], days: number | null): { since: string; parts: { name: Net; value: number }[] } | null {
  const last = history[history.length - 1];
  if (!last) return null;
  const from = days === null ? "" : dayOf(new Date(Date.now() - days * 86_400_000));
  // The count at the start of the period: the last one on or before it, else the first after.
  const first = [...history].reverse().find((d) => d.day <= from) ?? history[0];
  if (first.day === last.day) return null;
  const parts = (["RouGee", "Bluesky", "Nostr"] as Net[]).flatMap((name) =>
    first[name] === undefined || last[name] === undefined ? [] : [{ name, value: last[name]! - first[name]! }],
  );
  return { since: first.day, parts };
}
