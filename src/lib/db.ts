import { openDB, type DBSchema, type IDBPDatabase } from "idb";

interface RougeeDB extends DBSchema {
  /** Content-addressed local media blobs (dev fallback for IPFS). */
  media: {
    key: string; // content hash
    value: { hash: string; mime: string; blob: Blob; createdAt: number };
  };
  /** Encrypted wallet keystores, keyed by rouge1 address. */
  wallets: {
    key: string; // address
    value: {
      address: string;
      publicKey: string;
      /** AES-GCM encrypted JSON of { privateKey, mnemonic? } */
      ciphertext: string;
      iv: string;
      salt: string;
      createdAt: number;
    };
    indexes: { "by-created": number };
  };
  /** Small misc key/value store. */
  kv: {
    key: string;
    value: unknown;
  };
}

let dbPromise: Promise<IDBPDatabase<RougeeDB>> | null = null;

function connect(): Promise<IDBPDatabase<RougeeDB>> {
  if (!dbPromise) {
    dbPromise = openDB<RougeeDB>("rougee-gram", 1, {
      upgrade(database) {
        if (!database.objectStoreNames.contains("media")) {
          database.createObjectStore("media", { keyPath: "hash" });
        }
        if (!database.objectStoreNames.contains("wallets")) {
          const store = database.createObjectStore("wallets", {
            keyPath: "address",
          });
          store.createIndex("by-created", "createdAt");
        }
        if (!database.objectStoreNames.contains("kv")) {
          database.createObjectStore("kv");
        }
      },
      terminated() {
        dbPromise = null;
      },
    });
  }
  return dbPromise;
}

/**
 * Run a database operation, reconnecting once if it fails. iOS can close the
 * connection behind our back (app in the background, storage process
 * restarted), often without a `close` event, and every later call on it throws
 * "The database connection is closing". `run` may be called twice, so it must
 * be safe to repeat.
 */
export async function withDb<T>(run: (database: IDBPDatabase<RougeeDB>) => Promise<T>): Promise<T> {
  const used = connect();
  try {
    return await run(await used);
  } catch (e) {
    console.warn("[db] reconnecting after", e);
    if (dbPromise === used) dbPromise = null;
    used.then((d) => d.close()).catch(() => {});
    return run(await connect());
  }
}
