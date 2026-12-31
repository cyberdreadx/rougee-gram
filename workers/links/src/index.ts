/**
 * RouGee link previews.
 *
 *   GET /preview?url=<http(s) url>
 *     -> { title, description, image, site, adult }   (title "" = nothing to show)
 *
 * Results are kept for a week (an hour when the page gave nothing).
 */
import { sqlKv, type KvStore } from "../../_shared/sqlkv";
export { KvStore } from "../../_shared/sqlkv";

export interface Env {
  KVSTORE: DurableObjectNamespace<KvStore>;
  LIMITER: { limit(o: { key: string }): Promise<{ success: boolean }> };
  ALLOW_ORIGIN?: string;
}

export interface Preview {
  title: string;
  description: string;
  image: string;
  site: string;
  /** The page labels itself adult. */
  adult: boolean;
}

const EMPTY: Preview = { title: "", description: "", image: "", site: "", adult: false };
const WEEK = 7 * 86_400;
const HOUR = 3_600;
const MAX_BYTES = 1_000_000;

/** A public web page address, or null for anything we won't fetch. */
export function publicUrl(raw: string, base?: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || u.port) return null;
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  // Names only: no IP addresses, no single-word or internal names.
  if (!/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(h)) return null;
  if (/\.(?:local|localhost|internal|lan|home|arpa|test|invalid)$/.test(h)) return null;
  u.hash = "";
  return u;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", middot: "·", bull: "•" };
export function clean(s: string, max: number): string {
  const text = s
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (m, dec, hex, name) => {
      if (name) return NAMED[name.toLowerCase()] ?? m;
      const c = dec ? parseInt(dec, 10) : parseInt(hex, 16);
      return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : "";
    })
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Follow redirects by hand, so each hop is checked too. */
async function open(start: URL, signal: AbortSignal): Promise<{ res: Response; url: URL } | null> {
  let url = start;
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url.href, {
      redirect: "manual",
      signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; RouGeeBot/1.0; +https://rougee.app)",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en",
      },
    });
    const to = res.status >= 300 && res.status < 400 ? res.headers.get("Location") : null;
    if (!to) return { res, url };
    await res.body?.cancel();
    const next = publicUrl(to, url.href);
    if (!next) return null;
    url = next;
  }
  return null;
}

/** Stop reading after MAX_BYTES; everything we want is near the top. */
function capped(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  let seen = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) {
        seen += chunk.byteLength;
        ctl.enqueue(chunk);
        if (seen > MAX_BYTES) ctl.terminate();
      },
    }),
  );
}

async function read(start: URL): Promise<Preview> {
  const signal = AbortSignal.timeout(6_000);
  const host = start.hostname.replace(/^(?:www|m)\./, "");

  // YouTube serves servers a consent page; its own lookup is reliable.
  if (host === "youtube.com" || host === "youtu.be" || host === "music.youtube.com") {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(start.href)}`, { signal });
    if (r.ok) {
      const o = (await r.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
      return { title: clean(o.title ?? "", 200), description: clean(o.author_name ?? "", 300), image: publicUrl(o.thumbnail_url ?? "")?.href ?? "", site: "YouTube", adult: false };
    }
    await r.body?.cancel();
  }

  const got = await open(start, signal);
  if (!got) return EMPTY;
  const { res, url } = got;
  if (!res.ok || !res.body || !/html/i.test(res.headers.get("Content-Type") ?? "")) {
    await res.body?.cancel();
    return EMPTY;
  }

  const meta: Record<string, string> = {};
  let titleTag = "";
  let inTitle = false;
  const rewriter = new HTMLRewriter()
    .on("meta", {
      element(el) {
        const k = (el.getAttribute("property") || el.getAttribute("name") || "").toLowerCase();
        const v = el.getAttribute("content");
        if (k && v && !(k in meta)) meta[k] = v;
      },
    })
    .on("title", {
      element() {
        inTitle = !titleTag; // the first one; later ones are inside SVGs
      },
      text(t) {
        if (inTitle) titleTag += t.text;
        if (t.lastInTextNode) inTitle = false;
      },
    });
  await rewriter.transform(new Response(capped(res.body), { headers: res.headers })).body?.pipeTo(new WritableStream());

  const pick = (...keys: string[]) => keys.map((k) => meta[k]).find((v) => v?.trim()) ?? "";
  const image = clean(pick("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"), 2000);
  return {
    title: clean(pick("og:title", "twitter:title") || titleTag, 200),
    description: clean(pick("og:description", "twitter:description", "description"), 300),
    image: (image && publicUrl(image, url.href)?.href) || "",
    site: clean(pick("og:site_name"), 60),
    adult: /adult|mature|RTA-5042|^18\+?$/i.test(pick("rating")),
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const headers = {
      "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
      "Access-Control-Allow-Methods": "GET,OPTIONS",
      "Content-Type": "application/json",
    };
    const json = (body: unknown, status = 200, maxAge = 0) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { ...headers, "Cache-Control": maxAge ? `public, max-age=${maxAge}` : "no-store" },
      });
    if (request.method === "OPTIONS") return new Response(null, { headers });
    const { pathname, searchParams } = new URL(request.url);
    if (request.method !== "GET" || pathname !== "/preview") return json({ error: "not found" }, 404);

    const raw = searchParams.get("url") ?? "";
    const url = raw.length <= 2000 ? publicUrl(raw) : null;
    if (!url) return json({ error: "unsupported url" }, 400);

    const kv = sqlKv(env.KVSTORE);
    const key = `p1:${url.href}`;
    const hit = (await kv.get(key, "json")) as Preview | null;
    if (hit) return json(hit, 200, hit.title ? 86_400 : HOUR);

    const ip = request.headers.get("CF-Connecting-IP") ?? "";
    if (!(await env.LIMITER.limit({ key: ip })).success) return json({ error: "slow down" }, 429);

    const preview = await read(url).catch(() => EMPTY);
    await kv.put(key, JSON.stringify(preview), { expirationTtl: preview.title ? WEEK : HOUR });
    return json(preview, 200, preview.title ? 86_400 : HOUR);
  },
};
