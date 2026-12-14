/**
 * KV-compatible storage on a SQLite-backed Durable Object.
 *
 * Cloudflare's free plan allows only 1,000 KV writes a day, shared by every
 * Worker on the account — view counts, story views, ad impressions and
 * translations ran through that in hours. SQLite Durable Objects are on the
 * free plan too, with ~100x the write allowance, and need no namespace to be
 * created by hand (`wrangler deploy` sets them up from the [[migrations]]).
 *
 * `sqlKv(env.KVSTORE, env.OLD_KV, ctx)` returns an object with the
 * KVNamespace methods these Workers use (get / put / delete / list,
 * `expirationTtl`), so a Worker switches with one line. When the old KV
 * namespace is still bound, nothing stored before the move is lost: a key not
 * yet in SQLite is read from KV once and copied over, and in the background
 * the old namespace is copied across in small batches (expiry times kept).
 * Writes and lists never touch KV again once that's done.
 */
import { DurableObject } from "cloudflare:workers";

type Row = {
  v: string | null;
  exp: number | null;
};

export class KvStore extends DurableObject<Record<string, unknown>> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Record<string, unknown>) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // v NULL = deleted (a tombstone, so the old-KV fallback can't resurrect it).
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT, exp INTEGER)",
    );
  }

  /** undefined = never stored here; null = deleted/expired; string = value. */
  async read(k: string): Promise<string | null | undefined> {
    const rows = this.sql.exec<Row>("SELECT v, exp FROM kv WHERE k = ?", k).toArray();
    if (rows.length === 0) return undefined;
    const { v, exp } = rows[0];
    if (exp !== null && exp <= Date.now()) {
      this.sql.exec("UPDATE kv SET v = NULL, exp = NULL WHERE k = ?", k);
      return null;
    }
    return v;
  }

  async write(k: string, v: string | null, ttlSeconds?: number): Promise<void> {
    const exp = v !== null && ttlSeconds ? Date.now() + ttlSeconds * 1000 : null;
    this.sql.exec(
      "INSERT INTO kv (k, v, exp) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, exp = excluded.exp",
      k,
      v,
      exp,
    );
  }

  /** Keys under a prefix after `after`, in key order. Includes tombstones (v null). */
  async scan(prefix: string, after: string, limit: number): Promise<{ k: string; live: boolean }[]> {
    const now = Date.now();
    return this.sql
      .exec<{ k: string; v: string | null; exp: number | null }>(
        "SELECT k, v, exp FROM kv WHERE k >= ? AND k < ? AND k > ? ORDER BY k LIMIT ?",
        prefix,
        prefix + "￿",
        after,
        limit,
      )
      .toArray()
      .map((r) => ({ k: r.k, live: r.v !== null && (r.exp === null || r.exp > now) }));
  }
}

type GetType = "text" | "json" | { type?: "text" | "json" };
interface ListOpts {
  prefix?: string;
  limit?: number;
  cursor?: string;
}
interface ListResult {
  keys: { name: string }[];
  list_complete: boolean;
  cursor?: string;
}

export interface SqlKv {
  get(key: string, type?: GetType): Promise<any>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts?: ListOpts): Promise<ListResult>;
}

const MIGRATED = "\u0000migrated"; // sorts before every real key; never listed
let migrating = false;

/** Copy the next batch of the old namespace into SQLite (best-effort). */
async function migrateBatch(store: DurableObjectStub<KvStore>, legacy: KVNamespace): Promise<void> {
  if (migrating) return;
  migrating = true;
  try {
    const state = await store.read(MIGRATED);
    if (state === "done") return;
    const page = await legacy.list({ cursor: state || undefined, limit: 40 });
    for (const key of page.keys) {
      if ((await store.read(key.name)) !== undefined) continue; // already here
      const v = await legacy.get(key.name);
      if (v === null) continue;
      const ttl = key.expiration ? key.expiration - Math.floor(Date.now() / 1000) : undefined;
      if (ttl !== undefined && ttl <= 0) continue;
      await store.write(key.name, v, ttl);
    }
    await store.write(MIGRATED, page.list_complete ? "done" : page.cursor);
  } catch {
    /* KV quota hit or similar — try again on a later request */
  } finally {
    migrating = false;
  }
}

export function sqlKv(
  ns: DurableObjectNamespace<KvStore>,
  legacy?: KVNamespace | null,
  ctx?: { waitUntil(p: Promise<unknown>): void },
): KVNamespace {
  // One object holds everything (single-writer, strongly consistent) — ample
  // for these small counters/indexes.
  const store = ns.get(ns.idFromName("main"));
  const asJson = (t?: GetType) => t === "json" || (typeof t === "object" && t?.type === "json");
  if (legacy && ctx) ctx.waitUntil(migrateBatch(store, legacy));

  const kv: SqlKv = {
    async get(key, type) {
      let v = await store.read(key);
      if (v === undefined && legacy) {
        // Not copied over yet: read the old namespace once, then keep it here.
        v = await legacy.get(key).catch(() => null);
        if (v !== null) await store.write(key, v);
      }
      if (v === null || v === undefined) return null;
      if (!asJson(type)) return v;
      try {
        return JSON.parse(v);
      } catch {
        return null;
      }
    },
    async put(key, value, opts) {
      await store.write(key, String(value), opts?.expirationTtl);
    },
    async delete(key) {
      await store.write(key, null);
    },
    async list(opts = {}) {
      const prefix = opts.prefix ?? "";
      const limit = Math.min(1000, Math.max(1, opts.limit ?? 1000));
      let after = opts.cursor ? atob(opts.cursor) : "";
      const names: string[] = [];
      // Skip tombstones/expired rows while filling the page.
      for (let guard = 0; guard < 20 && names.length <= limit; guard++) {
        const rows = await store.scan(prefix, after, limit + 1);
        for (const r of rows) if (r.live && r.k !== MIGRATED) names.push(r.k);
        if (rows.length < limit + 1) break;
        after = rows[rows.length - 1].k;
      }
      const page = names.slice(0, limit);
      const more = names.length > limit;
      return {
        keys: page.map((name) => ({ name })),
        list_complete: !more,
        cursor: more ? btoa(page[page.length - 1]) : undefined,
      };
    },
  };
  return kv as unknown as KVNamespace;
}
