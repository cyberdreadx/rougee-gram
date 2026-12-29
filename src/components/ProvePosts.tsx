import { useState } from "react";
import type { SocialPost } from "@rougechain/sdk";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Loader2 } from "lucide-react";
import { useAuth } from "@/store/auth";
import { decodeBody } from "@/lib/envelope";
import { getUnproven, provePosts } from "@/lib/postProof";
import Modal from "./Modal";
import { useToast } from "./Toast";

/** A line telling the author which post this is. */
function describe(p: SocialPost): { kind: string; text: string } {
  const d = decodeBody(p.body);
  if (d.kind === "text") return { kind: p.reply_to_id ? "Comment" : "Post", text: d.text };
  const x = d as { kind: string; data?: { t?: string; cap?: string; name?: string } };
  const t = x.data?.t ?? x.kind;
  return { kind: t.charAt(0).toUpperCase() + t.slice(1), text: x.data?.cap || x.data?.name || "" };
}

/**
 * Sign posts made before the node kept signatures. The list comes from the node,
 * so it's shown in full first: you only sign what you recognise as yours.
 */
export default function ProvePosts({ onClose }: { onClose: () => void }) {
  const { publicKey, wallet, isExtensionWallet } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const q = useQuery({
    queryKey: ["unproven", publicKey],
    enabled: !!publicKey,
    queryFn: () => getUnproven(publicKey),
    retry: 1,
  });
  const posts = q.data?.posts ?? [];
  const chosen = posts.filter((p) => !skip.has(p.id));
  const left = (q.data?.total ?? 0) - posts.length;

  const sign = async () => {
    if (!chosen.length || busy) return;
    setBusy(true);
    try {
      await provePosts({ wallet, publicKey, isExtensionWallet }, chosen);
      toast(chosen.length === 1 ? "Signed 1 post" : `Signed ${chosen.length} posts`, "success");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["unproven", publicKey] }),
        qc.invalidateQueries({ queryKey: ["post-proof"] }),
      ]);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't sign your posts", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal onClose={busy ? () => {} : onClose} title="Sign my older posts" layer="z-[80]">
      {q.isLoading ? (
        <Loader2 className="mx-auto my-8 h-5 w-5 animate-spin text-ink-muted" />
      ) : q.isError ? (
        <p className="py-8 text-center text-sm text-ink-muted">Couldn't load your posts. Try again in a moment.</p>
      ) : q.data === null ? (
        <p className="py-8 text-center text-sm text-ink-muted">
          The RougeChain node doesn't keep signatures yet. This will work once it's updated.
        </p>
      ) : posts.length === 0 ? (
        <div className="py-8 text-center">
          <BadgeCheck className="mx-auto mb-2 h-8 w-8 text-emerald-400" />
          <p className="text-sm">All your posts have a signature.</p>
        </div>
      ) : (
        <>
          <p className="text-sm text-ink-muted">
            These have no saved signature. Sign them now and anyone can check they're really yours. They'll say "Signed
            later" with today's date. Untick anything you don't recognise.
          </p>
          <div className="mt-3 max-h-[45vh] space-y-1 overflow-y-auto overscroll-contain">
            {posts.map((p) => {
              const d = describe(p);
              return (
                <label key={p.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-white/5">
                  <input
                    type="checkbox"
                    className="h-4 w-4 shrink-0 accent-rouge-500"
                    checked={!skip.has(p.id)}
                    disabled={busy}
                    onChange={() =>
                      setSkip((cur) => {
                        const next = new Set(cur);
                        if (!next.delete(p.id)) next.add(p.id);
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{d.text || d.kind}</span>
                    <span className="block text-xs text-ink-muted">
                      {d.kind} · {new Date(p.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {left > 0 && <p className="mt-2 text-xs text-ink-muted">{left} more after these.</p>}
          <button className="btn-primary mt-4 w-full" disabled={busy || !chosen.length} onClick={() => void sign()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : `Sign ${chosen.length} ${chosen.length === 1 ? "post" : "posts"}`}
          </button>
        </>
      )}
    </Modal>
  );
}
