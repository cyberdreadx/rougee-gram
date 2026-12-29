import { useState } from "react";
import type { SocialPost } from "@rougechain/sdk";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Check, Clock, Copy, Loader2, ShieldAlert, ShieldQuestion } from "lucide-react";
import { useAuth } from "@/store/auth";
import { resolveAddress, shortAddress } from "@/lib/format";
import { getProofStatus } from "@/lib/postProof";
import Modal from "./Modal";
import ProvePosts from "./ProvePosts";
import { VerifiedName } from "./UserLink";

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** A post's details, and whether its author's signature checks out (checked on this device). */
export default function PostInfoModal({ post, onClose }: { post: SocialPost; onClose: () => void }) {
  const { publicKey } = useAuth();
  const isMine = publicKey === post.author_pubkey;
  const [proving, setProving] = useState(false);
  const { data: address } = useQuery({
    queryKey: ["address", post.author_pubkey],
    queryFn: () => resolveAddress(post.author_pubkey),
    staleTime: Infinity,
  });
  const q = useQuery({
    queryKey: ["post-proof", post.id],
    queryFn: () => getProofStatus(post),
    staleTime: 30_000,
    retry: 1,
  });
  const s = q.data;

  if (proving) return <ProvePosts onClose={() => setProving(false)} />;

  return (
    <Modal onClose={onClose} title="Post info" layer="z-[80]">
      <div data-testid="proof" data-state={s?.state ?? (q.isError ? "error" : "loading")}>
        {q.isLoading ? (
          <Banner icon={<Loader2 className="h-5 w-5 animate-spin" />} title="Checking the signature…" />
        ) : !s ? (
          <Banner icon={<ShieldQuestion className="h-5 w-5" />} title="Couldn't check right now">
            <button className="text-rouge-400 hover:underline" onClick={() => void q.refetch()}>
              Try again
            </button>
          </Banner>
        ) : s.state === "valid" && s.proof.kind === "original" ? (
          <Banner tone="good" icon={<BadgeCheck className="h-5 w-5" />} title="Signature verified">
            Signed by this account's key when it was posted, and not changed since. Your device checked this itself.
          </Banner>
        ) : s.state === "valid" ? (
          <Banner tone="good" icon={<BadgeCheck className="h-5 w-5" />} title={`Signed later, on ${when(s.signedAt)}`}>
            This account's key confirmed the post after it was made, and it hasn't changed since. It doesn't prove the
            original date. Your device checked this itself.
          </Banner>
        ) : s.state === "invalid" ? (
          <Banner tone="bad" icon={<ShieldAlert className="h-5 w-5" />} title="Signature doesn't match">
            {s.why} Don't rely on who this post says it's from.
          </Banner>
        ) : s.state === "soon" ? (
          <Banner icon={<Clock className="h-5 w-5" />} title="Proof ready soon">
            New posts can be checked about 5 minutes after posting. Look again after {when(s.at)}.
          </Banner>
        ) : (
          <Banner icon={<ShieldQuestion className="h-5 w-5" />} title="No saved signature">
            The RougeChain node checks every signature when a post is made, but it didn't keep this one.
            {isMine && (
              <button className="btn-primary mt-3 w-full" onClick={() => setProving(true)}>
                Sign my older posts
              </button>
            )}
          </Banner>
        )}
      </div>

      <div className="mt-4 space-y-3">
        <Line label="Posted by">
          <VerifiedName pubkey={post.author_pubkey} />
        </Line>
        <Line label="Account" copy={address}>
          <span className="font-mono text-xs">{address ? shortAddress(address, 14, 8) : "…"}</span>
        </Line>
        <Line label="Posted">{when(Date.parse(post.created_at))}</Line>
        {s?.state === "valid" && <Line label="Signed">{when(s.signedAt)}</Line>}
        <Line label="Post ID" copy={post.id}>
          <span className="font-mono text-xs">{shortAddress(post.id, 14, 8)}</span>
        </Line>
        {(s?.state === "valid" || s?.state === "invalid") && (
          <Line label="Signature" copy={s.proof.signature}>
            <span className="font-mono text-xs">{shortAddress(s.proof.signature, 14, 8)}</span>
          </Line>
        )}
        {s?.state === "valid" && (
          <Line label="Full proof" copy={JSON.stringify({ post, proof: s.proof }, null, 2)}>
            <span className="text-xs text-ink-muted">Copy it to check with other tools</span>
          </Line>
        )}
      </div>
      <p className="mt-4 text-xs leading-relaxed text-ink-muted">
        Signatures use ML-DSA-65, which is built to resist quantum computers. A signature covers the post's words and its
        links to photos and videos, not the media files themselves. Posts are kept by the RougeChain node, not in blocks.
      </p>
    </Modal>
  );
}

function Banner({
  icon,
  title,
  tone,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  tone?: "good" | "bad";
  children?: React.ReactNode;
}) {
  const color =
    tone === "good"
      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
      : tone === "bad"
        ? "border-rose-500/40 bg-rose-500/10 text-rose-400"
        : "border-ink-border bg-ink-soft text-ink-muted";
  return (
    <div className={`flex gap-3 rounded-xl border p-3 ${color}`}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-white">{title}</div>
        {children && <div className="mt-0.5 text-xs leading-relaxed text-white/70">{children}</div>}
      </div>
    </div>
  );
}

function Line({ label, copy, children }: { label: string; copy?: string; children: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="w-20 shrink-0 text-xs text-ink-muted">{label}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {copy && (
        <button
          className="shrink-0 rounded-lg p-1.5 text-ink-muted hover:bg-white/5 hover:text-white"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={() => {
            void navigator.clipboard.writeText(copy).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
}
