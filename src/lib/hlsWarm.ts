/**
 * Pre-fetch what an HLS player needs to start (master playlist, the first
 * listed rendition — where Safari and hls.js both begin — its init + first
 * segment, and the default audio rendition), so a later <video> starts from
 * the HTTP cache. Cloudflare Stream serves these as public + CORS.
 */
const warmed = new Set<string>();

const resolve = (base: string, rel: string) => new URL(rel, base).toString();

async function text(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(String(res.status));
  return res.text();
}

/** Init + first segment of a media playlist. */
async function warmMedia(url: string): Promise<void> {
  const body = await text(url);
  const lines = body.split("\n").map((l) => l.trim());
  const map = /#EXT-X-MAP:URI="([^"]+)"/.exec(body)?.[1];
  const seg = lines.find((l) => l && !l.startsWith("#"));
  await Promise.all(
    [map, seg].filter((u): u is string => !!u).map((u) => fetch(resolve(url, u)).then((r) => r.arrayBuffer())),
  );
}

export async function warmHls(master: string): Promise<void> {
  if (warmed.has(master)) return;
  warmed.add(master);
  try {
    const body = await text(master);
    const lines = body.split("\n").map((l) => l.trim());
    const tasks: Promise<void>[] = [];
    const audio = /#EXT-X-MEDIA:[^\n]*TYPE=AUDIO[^\n]*DEFAULT=YES[^\n]*URI="([^"]+)"/.exec(body)?.[1];
    if (audio) tasks.push(warmMedia(resolve(master, audio)));
    const i = lines.findIndex((l) => l.startsWith("#EXT-X-STREAM-INF"));
    const variant = i >= 0 ? lines.slice(i + 1).find((l) => l && !l.startsWith("#")) : undefined;
    if (variant) tasks.push(warmMedia(resolve(master, variant)));
    await Promise.all(tasks);
  } catch {
    /* best-effort */
  }
}
