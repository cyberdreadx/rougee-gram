/**
 * RouGee → Bluesky account provisioning.
 *
 *   POST /create  {signed:{payload:{action:"bsky-create", handle, password, timestamp, nonce}, signature, public_key}}
 *       -> { did, handle }
 *   POST /delete  {signed:{payload:{action:"bsky-delete", did, timestamp, nonce}, signature, public_key}}
 *       -> { deleted: true }   (only the auto-created account of that same wallet)
 *
 * Proves wallet ownership (RougeChain signature, fresh timestamp), then on
 * RouGee's own Bluesky server (PDS): mints a single-use invite code and creates
 * the account with a placeholder email derived from the wallet's public key —
 * so it's one Bluesky account per RouGee wallet (the PDS rejects a duplicate
 * email; we then report the existing account as fine).
 *
 * The account password is derived on the device from the wallet's private key
 * and only passes through here once, to the PDS. Nothing is stored.
 */
import { verifyTransaction } from "@rougechain/sdk";

export interface Env {
  ALLOW_ORIGIN?: string;
  PDS_URL: string;
  HANDLE_DOMAIN: string;
  EMAIL_DOMAIN: string;
  PDS_ADMIN_PASSWORD: string;
  LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

function cors(env: Env): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Methods": "POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}
const json = (body: unknown, status: number, env: Env) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(env) } });

/** Same derivation as the app (src/lib/bskyAuto.ts): sha256(publicKey)[0..20]. */
export async function emailFor(publicKey: string, domain: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(publicKey)));
  const hex = [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `u-${hex.slice(0, 20)}@${domain}`;
}

/** First label of a handle: 3–30 chars, a–z 0–9 and inner hyphens. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;

async function pds<T>(env: Env, method: string, body: unknown, admin = false): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(`${env.PDS_URL.replace(/\/$/, "")}/xrpc/${method}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(admin ? { Authorization: `Basic ${btoa(`admin:${env.PDS_ADMIN_PASSWORD}`)}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

async function pdsGet<T>(env: Env, method: string, params: Record<string, string>): Promise<{ ok: boolean; status: number; data: T }> {
  const q = new URLSearchParams(params).toString();
  const res = await fetch(`${env.PDS_URL.replace(/\/$/, "")}/xrpc/${method}?${q}`, {
    headers: { Authorization: `Basic ${btoa(`admin:${env.PDS_ADMIN_PASSWORD}`)}` },
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

/**
 * Delete the wallet's auto-created account (App Store 5.1.1(v): in-app account
 * deletion). The account's email is derived from the signing key, so a wallet
 * can only ever delete its own account, never one connected by app password.
 */
async function deleteAccount(p: Record<string, unknown>, publicKey: string, env: Env): Promise<Response> {
  const did = String(p.did ?? "");
  if (!/^did:(plc|web):[a-zA-Z0-9._:%-]{1,200}$/.test(did)) return json({ error: "bad did" }, 400, env);
  const info = await pdsGet<{ email?: string; error?: string }>(env, "com.atproto.admin.getAccountInfo", { did });
  if (info.status === 400 || info.status === 404) return json({ deleted: true, missing: true }, 200, env);
  if (!info.ok) return json({ error: "server unavailable" }, 502, env);
  if ((info.data.email ?? "").toLowerCase() !== (await emailFor(publicKey, env.EMAIL_DOMAIN)).toLowerCase())
    return json({ error: "not your account" }, 403, env);
  const r = await pds<{ error?: string; message?: string }>(env, "com.atproto.admin.deleteAccount", { did }, true);
  if (!r.ok) return json({ error: r.data.message || r.data.error || "couldn't delete account" }, 502, env);
  return json({ deleted: true }, 200, env);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    const url = new URL(request.url);
    if (request.method !== "POST" || (url.pathname !== "/create" && url.pathname !== "/delete"))
      return json({ error: "not found" }, 404, env);
    if (!env.PDS_ADMIN_PASSWORD) return json({ error: "provisioning not configured" }, 503, env);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (env.LIMITER && !(await env.LIMITER.limit({ key: ip })).success)
      return json({ error: "too many requests" }, 429, env);

    const body = (await request.json().catch(() => ({}))) as {
      signed?: { payload?: Record<string, unknown>; signature?: string; public_key?: string };
    };
    const signed = body.signed;
    if (!signed?.payload || !signed.signature || !signed.public_key) return json({ error: "missing signature" }, 400, env);
    const p = signed.payload;
    const ts = Number(p.timestamp);
    const wantAction = url.pathname === "/delete" ? "bsky-delete" : "bsky-create";
    if (p.action !== wantAction) return json({ error: "wrong action" }, 400, env);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000) return json({ error: "stale request" }, 400, env);
    let ok = false;
    try {
      ok = verifyTransaction(signed as never);
    } catch {
      ok = false;
    }
    if (!ok) return json({ error: "bad signature" }, 401, env);
    if (url.pathname === "/delete") return deleteAccount(p, signed.public_key, env);

    const password = String(p.password ?? "");
    if (password.length < 24 || password.length > 128) return json({ error: "bad password" }, 400, env);
    const label = String(p.handle ?? "").toLowerCase();
    if (!LABEL.test(label)) return json({ error: "bad handle" }, 400, env);

    const email = await emailFor(signed.public_key, env.EMAIL_DOMAIN);
    // Wanted handle first; if it's taken, fall back to one derived from the key.
    const fallback = `rg-${email.slice(2, 12)}`;
    for (const name of label === fallback ? [label] : [label, fallback]) {
      const invite = await pds<{ code?: string }>(env, "com.atproto.server.createInviteCode", { useCount: 1 }, true);
      if (!invite.ok || !invite.data.code) return json({ error: "server unavailable" }, 502, env);
      const handle = `${name}.${env.HANDLE_DOMAIN}`;
      const r = await pds<{ did?: string; handle?: string; error?: string; message?: string }>(
        env,
        "com.atproto.server.createAccount",
        { email, handle, password, inviteCode: invite.data.code },
      );
      if (r.ok && r.data.did) return json({ did: r.data.did, handle: r.data.handle ?? handle }, 200, env);
      const msg = `${r.data.error ?? ""} ${r.data.message ?? ""}`;
      if (/email/i.test(msg) && /taken|already|use/i.test(msg)) return json({ exists: true }, 200, env);
      if (r.data.error === "HandleNotAvailable" || /handle/i.test(msg)) continue;
      return json({ error: r.data.message || r.data.error || "couldn't create account" }, 502, env);
    }
    return json({ error: "handle unavailable" }, 409, env);
  },
};
