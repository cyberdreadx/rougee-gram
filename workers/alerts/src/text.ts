/** One thing somebody did, on Bluesky or Nostr. */
export interface Happening {
  kind: "like" | "reply" | "repost" | "quote" | "mention" | "follow";
  net: "Bluesky" | "Nostr";
  /** The post it happened to; happenings on the same one are sent together. */
  target: string;
  /** Screen the notification opens. */
  path: string;
  who: string;
  text?: string;
}

const VERB: Record<Happening["kind"], string> = {
  like: "liked your post",
  reply: "replied to you",
  repost: "reposted you",
  quote: "quoted your post",
  mention: "mentioned you",
  follow: "followed you",
};
const NOUN: Record<Happening["kind"], [string, string]> = {
  like: ["like", "likes"],
  reply: ["reply", "replies"],
  repost: ["repost", "reposts"],
  quote: ["quote", "quotes"],
  mention: ["mention", "mentions"],
  follow: ["follower", "followers"],
};

export interface Push {
  title: string;
  body: string;
  path: string;
}

/** Most notifications one person can get from a single check. */
export const MAX_PUSHES = 4;

const clip = (s: string, n: number) => {
  const c = [...s.replace(/\s+/g, " ").trim()];
  return c.length > n ? `${c.slice(0, n - 1).join("")}…` : c.join("");
};

/** "Ana and 2 others liked your post", one push per post and kind. */
export function toPushes(all: (Happening & { extra?: number })[]): Push[] {
  const groups = new Map<string, (Happening & { extra?: number })[]>();
  for (const h of all) {
    // Each reply says something different, so those stay separate.
    const key = h.kind === "reply" || h.kind === "mention" ? `${h.kind}:${h.path}:${h.who}` : `${h.net}:${h.kind}:${h.target}`;
    groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  const out = [...groups.values()].map((g) => {
    const names = [...new Set(g.map((h) => clip(h.who, 40)))];
    const others = names.length - 1 + g.reduce((n, h) => n + (h.extra ?? 0), 0);
    const who = others <= 0 ? names[0] : others === 1 && names[1] ? `${names[0]} and ${names[1]}` : `${names[0]} and ${others} ${others === 1 ? "other" : "others"}`;
    const text = g.find((h) => h.text)?.text;
    return { title: `${who} ${VERB[g[0].kind]}`, body: clip(text || `On ${g[0].net}`, 140), path: g[0].path };
  });
  if (out.length <= MAX_PUSHES) return out;
  const counts = new Map<Happening["kind"], number>();
  for (const h of all) counts.set(h.kind, (counts.get(h.kind) ?? 0) + 1 + (h.extra ?? 0));
  const body = [...counts].map(([k, n]) => `${n} ${NOUN[k][n === 1 ? 0 : 1]}`).join(", ");
  return [{ title: "You've been busy", body: `${body} on Bluesky and Nostr`, path: "/activity" }];
}
