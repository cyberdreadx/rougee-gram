/**
 * RouGee moderation — reports, review and the public hidden list.
 *
 *   POST /report   {network, kind, id, author?, reason, note?, reporter?}
 *       kind: "post" | "nostr" | "comment" | "account". Rate-limited per IP.
 *
 *   GET  /hidden   -> { posts:[id...], accounts:[pubkey...], mature:[id...] }
 *       Everything a moderator has hidden. The app filters these out of every
 *       feed, profile, comment list and story tray. Public, cached briefly.
 *
 *   Admin (Authorization: Bearer <ADMIN_TOKEN>):
 *   GET  /reports?status=open|all     -> { reports:[...] }
 *   POST /hide     {kind:"post"|"account"|"mature", id, reportId?}
 *       "mature" blurs a post as 18+ instead of hiding it.
 *   POST /unhide   {kind:"post"|"account"|"mature", id}
 *   POST /resolve  {reportId}           (dismiss without hiding)
 *
 *   GET  /admin    -> a small review page (asks for the token).
 *
 * Storage is one SQLite-backed Durable Object; the volumes here are tiny.
 */

export interface Env {
  MOD: DurableObjectNamespace;
  ADMIN_TOKEN?: string;
  NOTIFY_WEBHOOK?: string;
  ALLOW_ORIGIN?: string;
  APP_ORIGIN?: string;
}

const KINDS = new Set(["post", "nostr", "comment", "account"]);
const REASONS = new Set([
  "spam",
  "nudity",
  "harassment",
  "hate",
  "violence",
  "self_harm",
  "scam",
  "illegal",
  "ip",
  "other",
]);
const ID = /^[A-Za-z0-9:_\-.]{1,200}$/;
const REPORTS_PER_HOUR = 30;

function cors(env: Env): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
}
function json(body: unknown, status: number, env: Env, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...cors(env), ...extra },
  });
}
function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** Constant-time compare so the token can't be guessed byte by byte. */
function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function isAdmin(req: Request, env: Env): boolean {
  const h = req.headers.get("Authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  return safeEqual(token, env.ADMIN_TOKEN || "");
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    const store = env.MOD.get(env.MOD.idFromName("main"));

    try {
      if (url.pathname === "/admin" && req.method === "GET") {
        return new Response(ADMIN_HTML.replaceAll("__APP__", env.APP_ORIGIN || "https://rougee.app"), {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Robots-Tag": "noindex",
          },
        });
      }

      if (url.pathname === "/hidden" && req.method === "GET") {
        const res = await store.fetch("https://do/hidden");
        return json(await res.json(), 200, env, { "Cache-Control": "public, max-age=60" });
      }

      if (url.pathname === "/report" && req.method === "POST") {
        const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
        if (!b) return json({ error: "bad json" }, 400, env);
        const kind = str(b.kind, 20);
        const id = str(b.id, 200);
        const reason = str(b.reason, 20);
        if (!KINDS.has(kind) || !ID.test(id) || !REASONS.has(reason))
          return json({ error: "invalid report" }, 400, env);
        const report = {
          network: str(b.network, 20) || "mainnet",
          kind,
          id,
          author: str(b.author, 200),
          reason,
          note: str(b.note, 500),
          reporter: str(b.reporter, 200),
          ip: req.headers.get("CF-Connecting-IP") || "",
        };
        const res = await store.fetch("https://do/report", {
          method: "POST",
          body: JSON.stringify(report),
        });
        if (res.status === 429) return json({ error: "too many reports, try later" }, 429, env);
        if (env.NOTIFY_WEBHOOK) {
          const origin = new URL(req.url).origin;
          const text = `New report: ${reason} on ${kind} ${id}${report.note ? ` — "${report.note}"` : ""}\nReview: ${origin}/admin`;
          ctx.waitUntil(
            fetch(env.NOTIFY_WEBHOOK, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ content: text, text }),
            }).catch(() => undefined),
          );
        }
        return json({ ok: true }, 200, env);
      }

      if (["/reports", "/hide", "/unhide", "/resolve"].includes(url.pathname)) {
        if (!env.ADMIN_TOKEN) return json({ error: "ADMIN_TOKEN not set" }, 503, env);
        if (!isAdmin(req, env)) return json({ error: "unauthorized" }, 401, env);
        const res = await store.fetch(`https://do${url.pathname}${url.search}`, {
          method: req.method,
          body: req.method === "POST" ? await req.text() : undefined,
        });
        return json(await res.json(), res.status, env);
      }

      return json({ error: "not found" }, 404, env);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : "error" }, 500, env);
    }
  },
};

export class ModerationStore {
  private sql: SqlStorage;

  constructor(state: DurableObjectState) {
    this.sql = state.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS reports (
        rid INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        network TEXT, kind TEXT, target TEXT, author TEXT,
        reason TEXT, note TEXT, reporter TEXT, ip TEXT,
        status TEXT NOT NULL DEFAULT 'open'
      );
      CREATE INDEX IF NOT EXISTS reports_status ON reports(status, at);
      CREATE INDEX IF NOT EXISTS reports_ip ON reports(ip, at);
      CREATE TABLE IF NOT EXISTS hidden (
        kind TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (kind, id)
      );
    `);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const now = Date.now();
    const body = req.method === "POST" ? ((await req.json().catch(() => ({}))) as Record<string, string>) : {};
    const ok = (v: unknown, status = 200) =>
      new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });

    switch (url.pathname) {
      case "/hidden": {
        const rows = this.sql.exec("SELECT kind, id FROM hidden").toArray();
        return ok({
          posts: rows.filter((r) => r.kind === "post").map((r) => r.id),
          accounts: rows.filter((r) => r.kind === "account").map((r) => r.id),
          mature: rows.filter((r) => r.kind === "mature").map((r) => r.id),
        });
      }
      case "/report": {
        if (body.ip) {
          const recent = this.sql
            .exec("SELECT COUNT(*) AS n FROM reports WHERE ip = ? AND at > ?", body.ip, now - 3_600_000)
            .one().n as number;
          if (recent >= REPORTS_PER_HOUR) return ok({ error: "rate" }, 429);
        }
        this.sql.exec(
          `INSERT INTO reports (at, network, kind, target, author, reason, note, reporter, ip)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          now, body.network, body.kind, body.id, body.author, body.reason, body.note, body.reporter, body.ip,
        );
        return ok({ ok: true });
      }
      case "/reports": {
        const all = url.searchParams.get("status") === "all";
        const rows = this.sql
          .exec(
            `SELECT rid, at, network, kind, target, author, reason, note, reporter, status FROM reports
             ${all ? "" : "WHERE status = 'open'"} ORDER BY at DESC LIMIT 300`,
          )
          .toArray();
        const hidden = this.sql.exec("SELECT kind, id, at FROM hidden ORDER BY at DESC LIMIT 500").toArray();
        return ok({ reports: rows, hidden });
      }
      case "/hide":
      case "/unhide": {
        const kind = ["post", "account", "mature"].includes(body.kind) ? body.kind : "";
        if (!kind || !ID.test(body.id || "")) return ok({ error: "invalid" }, 400);
        if (url.pathname === "/hide") {
          this.sql.exec("INSERT OR REPLACE INTO hidden (kind, id, at) VALUES (?, ?, ?)", kind, body.id, now);
          if (body.reportId) this.sql.exec("UPDATE reports SET status = 'actioned' WHERE rid = ?", Number(body.reportId));
          // Close every other open report about the same target too.
          if (kind === "account")
            this.sql.exec(
              "UPDATE reports SET status = 'actioned' WHERE status = 'open' AND (author = ? OR target = ?)",
              body.id,
              body.id,
            );
          else
            this.sql.exec("UPDATE reports SET status = 'actioned' WHERE status = 'open' AND target = ?", body.id);
        } else {
          this.sql.exec("DELETE FROM hidden WHERE kind = ? AND id = ?", kind, body.id);
        }
        return ok({ ok: true });
      }
      case "/resolve": {
        this.sql.exec("UPDATE reports SET status = 'dismissed' WHERE rid = ?", Number(body.reportId));
        return ok({ ok: true });
      }
    }
    return ok({ error: "not found" }, 404);
  }
}

const ADMIN_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>RouGee moderation</title>
<style>
  :root { color-scheme: dark; }
  body { margin:0; background:#000; color:#f5f5f7; font:15px/1.4 -apple-system, system-ui, sans-serif; }
  header { position:sticky; top:0; background:rgba(0,0,0,.8); backdrop-filter:blur(20px); padding:14px 16px; border-bottom:1px solid #222; display:flex; gap:8px; align-items:center; }
  h1 { font-size:18px; margin:0; flex:1; }
  main { max-width:760px; margin:0 auto; padding:12px 16px 60px; }
  .card { background:#1c1c1e; border-radius:16px; padding:14px; margin:10px 0; }
  .muted { color:#8e8e93; font-size:13px; }
  .reason { display:inline-block; background:#e11d48; color:#fff; border-radius:999px; padding:2px 10px; font-size:12px; font-weight:600; }
  button, select { background:#2c2c2e; color:#fff; border:0; border-radius:999px; padding:8px 14px; font:inherit; font-size:14px; cursor:pointer; }
  button.danger { background:#e11d48; }
  .row { display:flex; flex-wrap:wrap; gap:8px; margin-top:10px; }
  a { color:#fb7185; word-break:break-all; }
  input { width:100%; box-sizing:border-box; background:#1c1c1e; color:#fff; border:1px solid #333; border-radius:12px; padding:12px; font:inherit; }
  code { font-size:12px; word-break:break-all; }
</style></head>
<body>
<header><h1>Moderation</h1>
  <select id="status"><option value="open">Open</option><option value="all">All</option></select>
  <button id="refresh">Refresh</button>
</header>
<main id="main"></main>
<script>
const APP = "__APP__";
const main = document.getElementById("main");
let token = localStorage.getItem("modToken") || "";
function esc(s){ return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function link(kind, id){
  if (kind === "post" || kind === "comment") return APP + "/p/" + encodeURIComponent(id);
  if (kind === "nostr") return APP + "/n/" + encodeURIComponent(id);
  return null;
}
function profileLink(pk){ return pk ? (/^[0-9a-f]{64}$/.test(pk) ? APP + "/nostr/" + pk : APP + "/u/" + encodeURIComponent(pk)) : null; }
async function api(path, body){
  const r = await fetch(path, { method: body ? "POST" : "GET", headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { localStorage.removeItem("modToken"); token = ""; askToken("Wrong token."); throw new Error("unauthorized"); }
  return r.json();
}
function askToken(msg){
  main.innerHTML = '<div class="card"><p>' + (msg || "Enter your ADMIN_TOKEN") + '</p><input id="tok" type="password" autocomplete="current-password"><div class="row"><button id="go">Unlock</button></div></div>';
  document.getElementById("go").onclick = () => { token = document.getElementById("tok").value.trim(); localStorage.setItem("modToken", token); load(); };
}
async function act(path, body){ await api(path, body); load(); }
async function load(){
  if (!token) return askToken();
  const status = document.getElementById("status").value;
  const data = await api("/reports?status=" + status);
  const reps = data.reports || [];
  let html = '<p class="muted">' + reps.length + ' report(s). Act within 24 hours of a report.</p>';
  for (const r of reps) {
    const l = link(r.kind, r.target), p = profileLink(r.author || (r.kind === "account" ? r.target : ""));
    html += '<div class="card"><span class="reason">' + esc(r.reason) + '</span> <span class="muted">' + esc(r.kind) + ' · ' + new Date(r.at).toLocaleString() + ' · ' + esc(r.status) + '</span>'
      + (r.note ? '<p>“' + esc(r.note) + '”</p>' : '')
      + '<p class="muted">Target: ' + (l ? '<a href="' + l + '" target="_blank" rel="noopener">' + esc(r.target) + '</a>' : '<code>' + esc(r.target) + '</code>') + '</p>'
      + (p ? '<p class="muted">Author: <a href="' + p + '" target="_blank" rel="noopener">' + esc(r.author || r.target) + '</a></p>' : '')
      + '<div class="row">'
      + (r.kind !== "account" ? '<button class="danger" data-a="hide" data-k="post" data-id="' + esc(r.target) + '" data-r="' + r.rid + '">Hide post</button>' : '')
      + (r.kind === "post" || r.kind === "nostr" ? '<button data-a="hide" data-k="mature" data-id="' + esc(r.target) + '" data-r="' + r.rid + '">Mark NSFW (18+)</button>' : '')
      + ((r.author || r.kind === "account") ? '<button class="danger" data-a="hide" data-k="account" data-id="' + esc(r.author || r.target) + '" data-r="' + r.rid + '">Remove account</button>' : '')
      + '<button data-a="resolve" data-r="' + r.rid + '">Dismiss</button></div></div>';
  }
  const hid = data.hidden || [];
  if (hid.length) {
    html += '<h3>Hidden or marked mature (' + hid.length + ')</h3>';
    for (const h of hid) html += '<div class="card"><span class="muted">' + esc(h.kind) + ' · ' + new Date(h.at).toLocaleString() + '</span><p><code>' + esc(h.id) + '</code></p><div class="row"><button data-a="unhide" data-k="' + esc(h.kind) + '" data-id="' + esc(h.id) + '">Restore</button></div></div>';
  }
  main.innerHTML = html;
  main.querySelectorAll("button[data-a]").forEach(b => b.onclick = () => {
    const a = b.dataset.a;
    if (a === "resolve") return act("/resolve", { reportId: b.dataset.r });
    if (a === "hide" && !confirm(b.dataset.k === "mature" ? "Blur this post as mature (18+) for everyone?" : "Hide this " + b.dataset.k + " for everyone?")) return;
    act("/" + a, { kind: b.dataset.k, id: b.dataset.id, reportId: b.dataset.r });
  });
}
document.getElementById("refresh").onclick = load;
document.getElementById("status").onchange = load;
load();
</script>
</body></html>`;
