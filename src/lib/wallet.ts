import { rc } from "./rouge";
import { resolveAddress } from "./format";
import { resolveUsername, normalizeUsername } from "./username";

/** Network fee for an XRGE transfer (same as tips: src/lib/write.ts). */
export const TRANSFER_FEE = 1;

export const looksLikeAddress = (s: string) => /^rouge1[0-9a-z]{20,90}$/.test(s.trim());

export interface Recipient {
  address: string;
  /** "@name" when the user typed a username. */
  label?: string;
}

/** "@name", "name" or "rouge1…" → a payable address. Null when it can't be found. */
export async function resolveRecipient(input: string): Promise<Recipient | null> {
  const raw = input.trim();
  if (!raw) return null;
  if (looksLikeAddress(raw)) return { address: raw.toLowerCase() };
  const name = normalizeUsername(raw.replace(/^@/, ""));
  if (!name) return null;
  const hit = await resolveUsername(name);
  if (!hit) return null;
  const address = await resolveAddress(hit.pubkey).catch(() => "");
  return address ? { address, label: `@${name}` } : null;
}

export interface WalletTx {
  id: string;
  time: number;
  dir: "in" | "out" | "self";
  amount: number;
  fee: number;
  /** The other side: an address for transfers out, a public key for transfers in. */
  counterparty: string;
  counterpartyIsKey: boolean;
}

interface RawTx {
  txId: string;
  blockTime: number;
  tx: {
    tx_type: string;
    from_pub_key: string;
    fee?: number;
    payload?: { to_pub_key_hex?: string; amount?: number; token_symbol?: string | null; faucet?: unknown };
  };
}

const PAGE = 200;
const MAX_SCAN = 3000;

/**
 * XRGE transfers to or from this account, newest first.
 *
 * The node has no per-address history yet, so this filters the chain-wide list
 * (it's small today). Swap for an address-filtered endpoint once the node has one.
 */
export async function loadHistory(publicKey: string, address: string): Promise<WalletTx[]> {
  const out: WalletTx[] = [];
  const me = new Set([publicKey, address].filter(Boolean));
  for (let offset = 0; offset < MAX_SCAN; offset += PAGE) {
    const res = (await rc().getTransactions({ limit: PAGE, offset })) as { txs?: RawTx[]; total?: number };
    const txs = res.txs ?? [];
    for (const t of txs) {
      if (t.tx.tx_type !== "transfer") continue;
      const p = t.tx.payload ?? {};
      if (p.token_symbol && p.token_symbol !== "XRGE") continue;
      const to = p.to_pub_key_hex ?? "";
      const fromMe = t.tx.from_pub_key === publicKey;
      const toMe = me.has(to);
      if (!fromMe && !toMe) continue;
      out.push({
        id: t.txId,
        time: t.blockTime,
        dir: fromMe && toMe ? "self" : fromMe ? "out" : "in",
        amount: Number(p.amount ?? 0),
        fee: Number(t.tx.fee ?? 0),
        counterparty: fromMe ? to : t.tx.from_pub_key,
        counterpartyIsKey: !fromMe,
      });
    }
    if (txs.length < PAGE || (res.total !== undefined && offset + PAGE >= res.total)) break;
  }
  return out.sort((a, b) => b.time - a.time);
}
