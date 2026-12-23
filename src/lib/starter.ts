/**
 * What new people are offered when they join: interests, and good accounts to
 * follow for each. Hand-picked, and checked to be active and free of content
 * warnings when added (December 2026). Handles and keys, not follower counts,
 * decide who is here.
 */
export interface StarterPerson {
  net: "bsky" | "nostr";
  /** Bluesky handle, or Nostr public key (hex). */
  id: string;
  name: string;
  about: string;
}

export interface Interest {
  id: string;
  label: string;
  emoji: string;
  /** Hashtags that tune the Discover feed. */
  tags: string[];
  people: StarterPerson[];
}

const b = (id: string, name: string, about: string): StarterPerson => ({ net: "bsky", id, name, about });
const n = (id: string, name: string, about: string): StarterPerson => ({ net: "nostr", id, name, about });

export const INTERESTS: Interest[] = [
  {
    id: "cyberpunk",
    label: "Cyberpunk",
    emoji: "🌃",
    tags: ["cyberpunk", "scifi", "synthwave", "vaporwave"],
    people: [
      b("kholbatar.bsky.social", "HolBat", "Sci-fi, cyberpunk and noir art"),
      b("404media.co", "404 Media", "Independent tech journalism"),
      b("alariko.bsky.social", "Alariko", "Dreamy illustrated scenes"),
    ],
  },
  {
    id: "music",
    label: "Music",
    emoji: "🎧",
    tags: ["music", "tunestr", "musician"],
    people: [
      b("bandcamp.com", "Bandcamp", "New independent music"),
      b("thequietus.com", "The Quietus", "Music and culture writing"),
      b("babayagashut.bsky.social", "Baba Yaga's Hut", "Underground and experimental shows"),
      n("b9d02cb8fddeb191701ec0648e37ed1f6afba263e0060fc06099a62851d25e04", "Tunestr", "Live music on Nostr"),
      n("bbef3fb73f1c628c2342097a8c463915885651c76c618ccd1fb9be7b56bf93aa", "Wavlake", "Independent artists on Nostr"),
    ],
  },
  {
    id: "art",
    label: "Art",
    emoji: "🎨",
    tags: ["art", "artstr", "illustration", "pixelart"],
    people: [
      b("rpancoast.bsky.social", "Ryan Pancoast", "Oil painter and illustrator"),
      b("thisiscolossal.com", "Colossal", "Art, craft and visual culture"),
      b("publicdomainrev.bsky.social", "The Public Domain Review", "Curious art from history"),
      b("wildnimue.bsky.social", "Wild Nimue", "Illustrator"),
    ],
  },
  {
    id: "spirit",
    label: "Spirituality",
    emoji: "🔮",
    tags: ["meditation", "tarot", "astrology", "spirituality"],
    people: [
      b("tarotaireadings.bsky.social", "Tarot Readings", "Daily tarot"),
      b("mindfulspot.bsky.social", "Mindful Spot", "Mindfulness and meditation"),
      b("tarot-secrets.bsky.social", "Eleonore Radtberger", "Tarot writer and artist"),
    ],
  },
  {
    id: "photo",
    label: "Photography",
    emoji: "📷",
    tags: ["photography", "photo", "streetphotography"],
    people: [
      b("lucyphoto.bsky.social", "Lucy", "35mm film and street photography"),
      b("ollyheadey.com", "Olly Headey", "Street photography, Edinburgh"),
      b("tarasmithson.bsky.social", "Tara Smithson", "Wildlife and nature"),
    ],
  },
  {
    id: "retro",
    label: "Retro",
    emoji: "🕹️",
    tags: ["retro", "retrogaming", "pixelart"],
    people: [
      b("archive.org", "Internet Archive", "Saving the old internet"),
      b("jeffsretrogaming.com", "Jeff's Retro Gaming", "Console repair and mods"),
      b("lospec.com", "Lospec", "Daily pixel art prompts"),
      b("itch.io", "itch.io", "Indie games"),
    ],
  },
  {
    id: "privacy",
    label: "Privacy",
    emoji: "🔐",
    tags: ["privacy", "cypherpunk", "opensource", "nostr"],
    people: [
      b("eff.org", "EFF", "Defending digital rights"),
      b("privacyguides.org", "Privacy Guides", "Tools to protect yourself"),
      n("84dee6e676e5bb67b4ad4e042cf70cbd8681155db535942fcc6a0533858a7240", "Edward Snowden", "Privacy advocate"),
      n("787338757fc25d65cd929394d5e7713cf43638e8d259e8dcf5c73b834eb851f2", "OpenSats", "Funding open-source builders"),
      n("6e468422dfb74a5738702a8823b9b28168abab8655faacb6853cd0ee15deee93", "Gigi", "Writer on freedom tech"),
    ],
  },
  {
    id: "film",
    label: "Film & animation",
    emoji: "🎬",
    tags: ["film", "animation", "filmmaking"],
    people: [
      b("ani-obsessive.bsky.social", "Animation Obsessive", "Rare animation from around the world"),
      b("smallbu.bsky.social", "SmallBu Animation", "Award-winning animation duo"),
    ],
  },
];

/** People for the chosen interests: taken in turn, so no interest crowds out another. */
export function starterPeople(interestIds: string[], max = 10): StarterPerson[] {
  const lists = INTERESTS.filter((i) => interestIds.includes(i.id)).map((i) => i.people);
  const out: StarterPerson[] = [];
  for (let k = 0; out.length < max && lists.some((l) => k < l.length); k++)
    for (const l of lists) if (l[k] && out.length < max) out.push(l[k]);
  return out;
}

/* ---- shown once, to accounts made on this device ---- */

const SETUP_KEY = "rougee:welcome-setup";
export const WELCOME_EVENT = "rougee:welcome-setup";

const read = (key: string): string => {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
};

export const markWelcomePending = () => write(SETUP_KEY, "1");
export const welcomePending = () => read(SETUP_KEY) === "1";
export const welcomeDone = () => write(SETUP_KEY, null);

/* ---- Bluesky follows wait for the account, which is made a little after sign-up ---- */

const queueKey = (owner: string) => `rougee:bsky-follow-queue:${owner}`;

export function queuedBskyFollows(owner: string): string[] {
  try {
    const v = JSON.parse(read(queueKey(owner)) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function setQueuedBskyFollows(owner: string, handles: string[]) {
  write(queueKey(owner), handles.length ? JSON.stringify([...new Set(handles)]) : null);
}
