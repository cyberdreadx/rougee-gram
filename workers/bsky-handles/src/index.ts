/**
 * Bluesky handle verification for name.rougee.app, served at the edge.
 *
 * GET https://<name>.rougee.app/.well-known/atproto-did → the account's DID
 * (plain text), looked up on RouGee's PDS. The PDS only answers from its own
 * accounts for handles under its service domain, so this can't loop back here.
 */
export interface Env {
  PDS_URL: string;
  HANDLE_DOMAIN: string;
}

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const TTL = 60; // seconds; short so a renamed handle verifies quickly

function text(body: string, status: number, cache = false): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": cache ? `public, max-age=${TTL}` : "no-store",
    },
  });
}

/** "name.rougee.app" → itself if it is a one-label handle under the domain. */
export function handleFor(host: string, domain: string): string | null {
  const h = host.toLowerCase().replace(/\.$/, "");
  const suffix = `.${domain.toLowerCase()}`;
  if (!h.endsWith(suffix)) return null;
  const label = h.slice(0, -suffix.length);
  return LABEL.test(label) ? h : null;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname !== "/.well-known/atproto-did") return text("Not found", 404);
    if (req.method !== "GET" && req.method !== "HEAD") return text("Method not allowed", 405);

    const handle = handleFor(url.hostname, env.HANDLE_DOMAIN);
    if (!handle) return text("Not found", 404);

    const cache = caches.default;
    const key = new Request(`https://${handle}/.well-known/atproto-did`);
    const hit = await cache.match(key);
    if (hit) return hit;

    let res: Response;
    try {
      const r = await fetch(
        `${env.PDS_URL}/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`,
        { headers: { accept: "application/json" } },
      );
      if (r.ok) {
        const { did } = (await r.json()) as { did?: string };
        res = typeof did === "string" && did.startsWith("did:")
          ? text(did, 200, true)
          : text("Not found", 404);
      } else if (r.status === 400 || r.status === 404) {
        res = text("Not found", 404, true); // no such handle on the PDS
      } else {
        return text("Upstream error", 502);
      }
    } catch {
      return text("Upstream error", 502);
    }
    ctx.waitUntil(cache.put(key, res.clone()));
    return res;
  },
};
