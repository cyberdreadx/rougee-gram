import type { SocialPost } from "@rougechain/sdk";
import { signRequest } from "@rougechain/sdk";
import { getConfig } from "./config";
import { signAndSubmit } from "./extensionSigner";
import { rc } from "./rouge";
import type { Writer } from "./write";

/**
 * Post proofs: the author's own ML-DSA-65 signature on a post, kept by the
 * RougeChain node and checked here, on the viewer's device, so the node's word
 * isn't needed. (Posts live in the node's database, not in blocks.)
 *
 * - "original": the signed request that made the post.
 * - "later": a signature the author added afterwards, for posts made before the
 *   node kept them. It covers a list of `{ id, hash }` signed together.
 */
export interface PostProof {
  kind: "original" | "later";
  /** The exact text that was signed. Never re-serialize it. */
  payload: string;
  signature: string;
  public_key: string;
  signed_at: number;
}

export type ProofStatus =
  | { state: "valid"; proof: PostProof; signedAt: number }
  /** There is a proof, but it doesn't fit this post. */
  | { state: "invalid"; proof: PostProof; why: string }
  /** Just posted: the node hands the signature out once it can't be replayed. */
  | { state: "soon"; at: number }
  | { state: "none" };

const base = () => getConfig().apiUrl.replace(/\/+$/, "");

/** Fields a post request is signed with. Anything else was signed as something else. */
const POST_FIELDS = new Set(["body", "replyToId", "from", "timestamp", "nonce", "chainId", "chain_id"]);
/** The node only accepts a request within 5 minutes of its timestamp (plus slack). */
const MAX_SKEW = 6 * 60_000;

/** What an author signs for a finished post. Must match the node's `post_hash`. */
export async function postHash(p: SocialPost): Promise<string> {
  const text = ["rougechain-post-v1", p.id, p.created_at, p.reply_to_id ?? "", p.body].join("\n");
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  if (!/^([0-9a-f]{2})+$/i.test(hex)) throw new Error("not hex");
  return Uint8Array.from(hex.match(/../g)!, (x) => parseInt(x, 16));
}

/** Why this proof doesn't vouch for this post, or null if it does. */
export async function checkProof(post: SocialPost, proof: PostProof): Promise<string | null> {
  if (proof.public_key.toLowerCase() !== post.author_pubkey.toLowerCase()) return "It was signed by a different account.";
  const { ml_dsa65 } = await import("@noble/post-quantum/ml-dsa.js");
  let ok = false;
  try {
    ok = ml_dsa65.verify(hexToBytes(proof.signature), new TextEncoder().encode(proof.payload), hexToBytes(proof.public_key));
  } catch {
    /* malformed: not valid */
  }
  if (!ok) return "The signature isn't valid.";
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(proof.payload) as Record<string, unknown>;
  } catch {
    return "The signed text can't be read.";
  }
  if (typeof p.timestamp !== "number") return "The signature has no date.";
  if (proof.kind === "later") {
    if (p.type !== "prove_posts" || !Array.isArray(p.posts)) return "It was signed for something else.";
    const hash = await postHash(post);
    const hit = (p.posts as { id?: unknown; hash?: unknown }[]).some((x) => x?.id === post.id && x?.hash === hash);
    return hit ? null : "The post isn't the one that was signed.";
  }
  if (Object.keys(p).some((k) => !POST_FIELDS.has(k))) return "It was signed for something else.";
  if (p.body !== post.body || (p.replyToId ?? null) !== (post.reply_to_id ?? null)) return "The post was changed after it was signed.";
  if (Math.abs(Date.parse(post.created_at) - p.timestamp) > MAX_SKEW) return "The post's date doesn't match when it was signed.";
  return null;
}

/** Fetch a post's proof and check it on this device. */
export async function getProofStatus(post: SocialPost): Promise<ProofStatus> {
  const res = await fetch(`${base()}/social/post/${encodeURIComponent(post.id)}/proof`);
  // A node from before proofs were kept doesn't have the route.
  if (res.status === 404) return { state: "none" };
  if (!res.ok) throw new Error("Couldn't reach the node");
  const d = (await res.json()) as { proof?: PostProof | null; available_at?: number };
  if (!d.proof) return d.available_at ? { state: "soon", at: d.available_at } : { state: "none" };
  const why = await checkProof(post, d.proof);
  if (why) return { state: "invalid", proof: d.proof, why };
  return { state: "valid", proof: d.proof, signedAt: (JSON.parse(d.proof.payload) as { timestamp: number }).timestamp };
}

/** Your posts with no proof yet (up to 100 at a time), or null if this node can't keep proofs. */
export async function getUnproven(pubkey: string): Promise<{ posts: SocialPost[]; total: number } | null> {
  const res = await fetch(`${base()}/social/user/${encodeURIComponent(pubkey)}/unproven`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Couldn't reach the node");
  const d = (await res.json()) as { posts: SocialPost[]; total: number };
  // Only ever offer your own posts for signing, whatever the node says.
  return { posts: d.posts.filter((p) => p.author_pubkey === pubkey), total: d.total };
}

/** Sign posts you made earlier: one signature (one wallet approval) for all of them. */
export async function provePosts(w: Writer, posts: SocialPost[]): Promise<void> {
  const list = await Promise.all(posts.map(async (p) => ({ hash: await postHash(p), id: p.id })));
  const fields = { type: "prove_posts", posts: list };
  const res = w.isExtensionWallet
    ? await signAndSubmit("/v2/social/post/prove", fields, w.publicKey)
    : await rc().submitTx("/v2/social/post/prove", signRequest(w.wallet!, fields));
  if (!res.success) throw new Error(res.error || "Couldn't save the proof");
}
