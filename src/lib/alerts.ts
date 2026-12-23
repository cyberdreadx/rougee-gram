/**
 * Phone alerts for Bluesky and Nostr (workers/alerts). The RougeChain node
 * covers RouGee itself; this tells our alerts server which public Bluesky and
 * Nostr accounts belong to this phone. No login or key is ever sent.
 */
import { getConfig } from "./config";

/** Fired when the phone's token arrives or the setting changes. */
export const ALERTS_EVENT = "rougee:alerts";
const TOKEN_KEY = "rougee:alerts-token";
const OFF_KEY = "rougee:alerts-off";
const SENT_KEY = "rougee:alerts-sent";
const RESEND_MS = 24 * 60 * 60_000;

const get = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const set = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* ignore */
  }
};

export const alertsSupported = () => !!getConfig().alertsWorkerUrl;
export const alertsOn = () => get(OFF_KEY) !== "1";

async function post(path: string, body: unknown): Promise<boolean> {
  const res = await fetch(`${getConfig().alertsWorkerUrl.replace(/\/$/, "")}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  return !!res?.ok;
}

/** This phone's Expo push token is known. */
export function startAlerts(expoToken: string): void {
  set(TOKEN_KEY, expoToken);
  window.dispatchEvent(new Event(ALERTS_EVENT));
}

/** Tell the server what to watch, when that changed or a day has passed. */
export async function syncAlerts(owner: string, did: string): Promise<void> {
  const token = get(TOKEN_KEY);
  if (!token || !alertsSupported() || !alertsOn()) return;
  // Loaded here, not at the top: sign-in code imports this file.
  const [{ getSigner }, { getNostrSocial, loadNostrLists }, { getHiddenBskyAuthors }] = await Promise.all([
    import("./nostrAuth"),
    import("./nostrSocial"),
    import("@/hooks/useBskyReels"),
  ]);
  await loadNostrLists(owner).catch(() => {});
  const nostr = await getSigner(owner).then((s) => s.pubkey, () => "");
  if (!nostr && !did) return;
  const skip = [...getNostrSocial().mutes, ...getHiddenBskyAuthors()].slice(0, 500);
  const body = JSON.stringify({ token, nostr, did, skip });
  const [at, last] = (get(SENT_KEY) ?? "").split(/\|(.*)/s);
  if (last === body && Date.now() - Number(at) < RESEND_MS) return;
  if (get(TOKEN_KEY) !== token || !alertsOn()) return; // signed out or switched off meanwhile
  if (await post("/register", JSON.parse(body))) set(SENT_KEY, `${Date.now()}|${body}`);
}

/** Sign-out: this phone stops getting them. */
export async function stopAlerts(): Promise<void> {
  const token = get(TOKEN_KEY);
  set(TOKEN_KEY, null);
  set(SENT_KEY, null);
  if (token && alertsSupported()) await post("/unregister", { token });
}

export async function setAlertsOn(on: boolean): Promise<void> {
  set(OFF_KEY, on ? null : "1");
  const token = get(TOKEN_KEY);
  set(SENT_KEY, null);
  if (on) window.dispatchEvent(new Event(ALERTS_EVENT));
  else if (token) await post("/unregister", { token });
}
