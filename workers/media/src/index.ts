/**
 * rougee-gram media Worker — R2-backed upload + range-aware serving.
 *
 *   POST /upload?key=<sha256hex>&ext=<ext>   body = raw file bytes
 *        headers: Content-Type: image/* | video/*  [X-Upload-Secret if enabled]
 *        -> { url, key }   (url is https://<worker>/f/<objectKey>)
 *
 *   GET  /f/<objectKey>                       -> the file, with Range support
 *
 * Objects are content-addressed (key = client sha256), so re-uploads dedupe.
 */

export interface Env {
  BUCKET: R2Bucket;
  ALLOW_ORIGIN?: string;
  UPLOAD_SECRET?: string;
  /** For Cloudflare Stream (adaptive HLS video) — set via wrangler secret. */
  CF_ACCOUNT_ID?: string;
  CF_STREAM_TOKEN?: string;
  /** "on" enables on-the-fly image resize via ?w= (needs Cloudflare Image
   *  Resizing on the zone — a custom domain, not workers.dev). Off by default. */
  RESIZE?: string;
  /** Cloudflare Images binding: resizes straight from the R2 stream. */
  IMAGES?: ImagesBinding;
}

/** Widths we'll actually serve for a ?w= request (clamp to a small menu so the
 *  edge cache stays warm instead of fragmenting across arbitrary sizes). */
const RESIZE_WIDTHS = [200, 400, 800, 1280];
function clampWidth(w: number): number {
  return RESIZE_WIDTHS.find((x) => w <= x) ?? RESIZE_WIDTHS[RESIZE_WIDTHS.length - 1];
}

const MAX_BYTES = 100 * 1024 * 1024; // keep in sync with the app's VIDEO_MAX_BYTES

function cors(env: Env, extra: Record<string, string> = {}): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Upload-Secret, Range",
    "Access-Control-Expose-Headers": "Content-Range, Content-Length, ETag, Accept-Ranges, X-Media-Resize",
    "Access-Control-Max-Age": "86400",
    ...extra,
  };
}

function json(body: unknown, status: number, env: Env): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...cors(env) },
  });
}

function parseRange(header: string): R2Range | undefined {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return undefined;
  const [, s, e] = m;
  if (s === "" && e === "") return undefined;
  if (s === "") return { suffix: Number(e) };
  const offset = Number(s);
  if (e === "") return { offset };
  return { offset, length: Number(e) - offset + 1 };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: cors(env) });
    }

    // ── Upload ────────────────────────────────────────────────
    if (request.method === "POST" && url.pathname === "/upload") {
      if (env.UPLOAD_SECRET && request.headers.get("X-Upload-Secret") !== env.UPLOAD_SECRET) {
        return json({ error: "unauthorized" }, 401, env);
      }
      const key = (url.searchParams.get("key") || "").replace(/[^a-f0-9]/gi, "").slice(0, 64);
      const ext = (url.searchParams.get("ext") || "bin").replace(/[^a-z0-9]/gi, "").slice(0, 8);
      if (!key) return json({ error: "missing key" }, 400, env);

      const contentType = request.headers.get("Content-Type") || "application/octet-stream";
      // Images and video, plus end-to-end encrypted message attachments: opaque
      // ciphertext the client uploads as `.enc` (the key never reaches us).
      const encrypted = ext === "enc" && contentType === "application/octet-stream";
      if (!encrypted && !/^(image|video)\//.test(contentType)) {
        return json({ error: "unsupported content type" }, 415, env);
      }
      const len = Number(request.headers.get("Content-Length") || "0");
      if (len && len > MAX_BYTES) return json({ error: "file too large" }, 413, env);
      if (!request.body) return json({ error: "empty body" }, 400, env);

      const objectKey = `media/${key}.${ext}`;
      const existing = await env.BUCKET.head(objectKey);
      if (!existing) {
        await env.BUCKET.put(objectKey, request.body, {
          httpMetadata: {
            contentType,
            cacheControl: "public, max-age=31536000, immutable",
          },
        });
      }
      return json({ url: `${url.origin}/f/${objectKey}`, key: objectKey }, 200, env);
    }

    // ── Cloudflare Stream upload (adaptive HLS) ───────────────
    if (request.method === "POST" && url.pathname === "/stream") {
      if (env.UPLOAD_SECRET && request.headers.get("X-Upload-Secret") !== env.UPLOAD_SECRET) {
        return json({ error: "unauthorized" }, 401, env);
      }
      if (!env.CF_ACCOUNT_ID || !env.CF_STREAM_TOKEN) {
        return json({ error: "stream not configured" }, 501, env);
      }
      const contentType = request.headers.get("Content-Type") || "video/mp4";
      if (!contentType.startsWith("video/")) {
        return json({ error: "video only" }, 415, env);
      }
      const buf = await request.arrayBuffer();
      const form = new FormData();
      form.append("file", new Blob([buf], { type: contentType }), "video");
      const res = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/stream`,
        { method: "POST", headers: { Authorization: `Bearer ${env.CF_STREAM_TOKEN}` }, body: form },
      );
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        result?: { uid?: string; playback?: { hls?: string }; thumbnail?: string };
        errors?: unknown;
      };
      if (!res.ok || !data.success || !data.result) {
        return json({ error: JSON.stringify(data.errors ?? data).slice(0, 200) }, 502, env);
      }
      return json(
        { uid: data.result.uid, hls: data.result.playback?.hls, thumbnail: data.result.thumbnail },
        200,
        env,
      );
    }

    // ── Cloudflare Stream DIRECT upload (tus) ─────────────────
    // The client uploads straight to Stream (not through this Worker), so the
    // ~100MB Worker request-body limit never applies — large videos are capped
    // only by maxDurationSeconds. We just mint the one-time upload URL here.
    if (request.method === "POST" && url.pathname === "/stream/direct") {
      if (env.UPLOAD_SECRET && request.headers.get("X-Upload-Secret") !== env.UPLOAD_SECRET) {
        return json({ error: "unauthorized" }, 401, env);
      }
      if (!env.CF_ACCOUNT_ID || !env.CF_STREAM_TOKEN) {
        return json({ error: "stream not configured" }, 501, env);
      }
      const body = (await request.json().catch(() => ({}))) as {
        bytes?: number;
        maxDurationSeconds?: number;
      };
      const bytes = Math.floor(Number(body.bytes) || 0);
      if (!bytes || bytes < 1) return json({ error: "missing byte length" }, 400, env);
      const maxDur = Math.min(Math.max(1, Math.floor(Number(body.maxDurationSeconds) || 180)), 21600);
      // tus creation: Stream returns a one-time upload URL in the Location header.
      const create = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/stream?direct_user=true`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.CF_STREAM_TOKEN}`,
            "Tus-Resumable": "1.0.0",
            "Upload-Length": String(bytes),
            "Upload-Metadata": `maxDurationSeconds ${btoa(String(maxDur))}`,
          },
        },
      );
      const uploadURL = create.headers.get("Location");
      const uid = create.headers.get("stream-media-id");
      if (!create.ok || !uploadURL) {
        const txt = await create.text().catch(() => "");
        return json({ error: `stream create failed (${create.status}): ${txt.slice(0, 160)}` }, 502, env);
      }
      return json({ uploadURL, uid }, 200, env);
    }

    // Poll a Stream video's processing status (client waits until readyToStream).
    if (request.method === "GET" && url.pathname === "/stream/status") {
      if (!env.CF_ACCOUNT_ID || !env.CF_STREAM_TOKEN) {
        return json({ error: "stream not configured" }, 501, env);
      }
      const uid = (url.searchParams.get("uid") || "").replace(/[^a-z0-9]/gi, "").slice(0, 64);
      if (!uid) return json({ error: "missing uid" }, 400, env);
      const r = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/stream/${uid}`,
        { headers: { Authorization: `Bearer ${env.CF_STREAM_TOKEN}` } },
      );
      const d = (await r.json().catch(() => ({}))) as {
        result?: {
          readyToStream?: boolean;
          playback?: { hls?: string };
          thumbnail?: string;
          status?: { state?: string; errorReasonText?: string };
        };
      };
      const res = d.result;
      if (!r.ok || !res) return json({ error: "status unavailable" }, 502, env);
      return json(
        {
          ready: !!res.readyToStream,
          hls: res.playback?.hls,
          thumbnail: res.thumbnail,
          state: res.status?.state,
          error: res.status?.state === "error" ? res.status?.errorReasonText || "processing failed" : undefined,
        },
        200,
        env,
      );
    }

    // A plain MP4 of a Stream video, for places that can't play HLS (Nostr apps).
    // Asking the first time makes Stream build it; ask again until it's ready.
    if (request.method === "POST" && url.pathname === "/stream/mp4") {
      if (env.UPLOAD_SECRET && request.headers.get("X-Upload-Secret") !== env.UPLOAD_SECRET) {
        return json({ error: "unauthorized" }, 401, env);
      }
      if (!env.CF_ACCOUNT_ID || !env.CF_STREAM_TOKEN) {
        return json({ error: "stream not configured" }, 501, env);
      }
      const uid = (url.searchParams.get("uid") || "").replace(/[^a-z0-9]/gi, "").slice(0, 64);
      if (!uid) return json({ error: "missing uid" }, 400, env);
      const api = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/stream/${uid}/downloads`;
      const ask = async (method: "GET" | "POST") => {
        const r = await fetch(api, { method, headers: { Authorization: `Bearer ${env.CF_STREAM_TOKEN}` } });
        const d = (await r.json().catch(() => ({}))) as {
          result?: { default?: { status?: string; url?: string } };
        };
        return r.ok ? d.result?.default : undefined;
      };
      const mp4 = (await ask("GET")) ?? (await ask("POST"));
      if (!mp4) return json({ error: "mp4 unavailable" }, 502, env);
      return json({ ready: mp4.status === "ready", failed: mp4.status === "error", url: mp4.url }, 200, env);
    }

    // ── Serve ─────────────────────────────────────────────────
    if (request.method === "GET" && url.pathname.startsWith("/f/")) {
      const objectKey = decodeURIComponent(url.pathname.slice(3));
      const rangeHeader = request.headers.get("Range");
      const range = rangeHeader ? parseRange(rangeHeader) : undefined;

      // On-the-fly image resize (opt-in): ?w=<px> serves a smaller variant so
      // grids/feeds don't download full-res photos into tiny cells. Needs
      // Cloudflare Image Resizing (RESIZE=on + a custom domain); otherwise the
      // param is ignored and the original is served. Never for range requests.
      const wParam = Number(url.searchParams.get("w"));
      // Why a ?w= request did or didn't resize, exposed as X-Media-Resize so
      // it can be checked from outside without reading Worker logs.
      let resizeNote = "";
      if (wParam > 0) {
        resizeNote =
          env.RESIZE !== "on" ? "skipped:resize-off" : !env.IMAGES ? "skipped:no-images-binding" : range ? "skipped:range" : "";
      }

      // Preferred: the Images binding transforms the R2 object stream directly.
      // (fetch() with cf.image needs an origin to pull from, but on a Worker
      // custom domain that inner request skips this Worker, so it found nothing
      // and every ?w= fell back to the full-size original.)
      if (env.RESIZE === "on" && env.IMAGES && !range && wParam > 0) {
        const width = clampWidth(wParam);
        const accept = request.headers.get("Accept") || "";
        const format: "image/webp" | "image/jpeg" = accept.includes("image/webp") ? "image/webp" : "image/jpeg";
        const cache = (caches as unknown as { default: Cache }).default;
        const variantKey = new Request(
          `${url.origin}/f/${encodeURIComponent(objectKey)}?w=${width}&fmt=${format.slice(6)}`,
        );
        const hit = await cache.match(variantKey);
        if (hit) return hit;
        const obj = await env.BUCKET.get(objectKey);
        const type = obj?.httpMetadata?.contentType || "";
        if (!obj) resizeNote = "skipped:not-found";
        else if (!type.startsWith("image/") || type === "image/gif") resizeNote = `skipped:type:${type || "none"}`;
        // Animated GIFs keep their frames as originals; only still images resize.
        if (obj && type.startsWith("image/") && type !== "image/gif") {
          try {
            const out = await env.IMAGES.input(obj.body)
              .transform({ width, fit: "scale-down" })
              .output({ format, quality: 82 });
            const res = out.response({
              headers: {
                ...cors(env),
                "Cache-Control": "public, max-age=31536000, immutable",
                Vary: "Accept",
                "X-Media-Resize": `ok:${width}:${format}`,
              },
            });
            ctx.waitUntil(cache.put(variantKey, res.clone()));
            return res;
          } catch (e) {
            console.error("[media] resize failed", e);
            resizeNote = `error:${String((e as Error)?.message || e).slice(0, 120)}`;
            // fall through to the original
          }
        }
      }

      if (env.RESIZE === "on" && !env.IMAGES && !range && wParam > 0) {
        const width = clampWidth(wParam);
        const origin = `${url.origin}/f/${encodeURIComponent(objectKey)}`;
        const resized = await fetch(origin, {
          cf: { image: { width, fit: "scale-down", format: "auto", quality: 82 } },
          headers: { Accept: request.headers.get("Accept") || "image/*" },
        } as unknown as RequestInit);
        if (resized.ok) {
          const h = new Headers(resized.headers);
          for (const [k, v] of Object.entries(cors(env))) h.set(k, v);
          h.set("Cache-Control", "public, max-age=31536000, immutable");
          return new Response(resized.body, { status: resized.status, headers: h });
        }
        // fall through to the original on any resize failure
      }

      // Edge-cache full (non-range) reads so repeat loads skip R2 entirely.
      // Objects are content-addressed, so they never change. Key ignores the
      // query (so ?w= requests that fall through to the original share one
      // entry). Cloudflare ignores the Cache API on *.workers.dev — this takes
      // effect once the Worker is served from a custom domain on a CF zone.
      const cache = (caches as unknown as { default: Cache }).default;
      const cacheKey = new Request(`${url.origin}/f/${encodeURIComponent(objectKey)}`);
      if (!range) {
        const hit = await cache.match(cacheKey);
        if (hit) {
          if (!resizeNote) return hit;
          const h = new Headers(hit.headers);
          h.set("X-Media-Resize", resizeNote);
          return new Response(hit.body, { status: hit.status, headers: h });
        }
      }

      const obj = await env.BUCKET.get(objectKey, range ? { range } : undefined);
      if (!obj) return new Response("Not found", { status: 404, headers: cors(env) });

      const headers = new Headers(cors(env));
      obj.writeHttpMetadata(headers);
      headers.set("ETag", obj.httpEtag);
      headers.set("Accept-Ranges", "bytes");
      headers.set("Cache-Control", "public, max-age=31536000, immutable");

      if (range && obj.range) {
        const total = obj.size;
        const r = obj.range as { offset?: number; length?: number };
        const offset = r.offset ?? 0;
        const length = r.length ?? total - offset;
        headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${total}`);
        headers.set("Content-Length", String(length));
        return new Response(obj.body, { status: 206, headers });
      }
      const resp = new Response(obj.body, { headers });
      if (!range) ctx.waitUntil(cache.put(cacheKey, resp.clone())); // populate edge cache
      if (resizeNote) resp.headers.set("X-Media-Resize", resizeNote);
      return resp;
    }

    if (url.pathname === "/") {
      return json({ ok: true, service: "rougee-gram-media" }, 200, env);
    }
    return new Response("Not found", { status: 404, headers: cors(env) });
  },
};
