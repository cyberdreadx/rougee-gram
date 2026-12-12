import { useState } from "react";
import { feedImageWidth } from "@/lib/media";
import { Lock, Heart, MessageCircle, Coins, Share2, Loader2, Globe } from "lucide-react";
import { useAuth } from "@/store/auth";
import { usePost, usePostStats, usePostTips, useShareCount } from "@/hooks/useSocial";
import { useProfile } from "@/hooks/useProfile";
import { decodeBody } from "@/lib/envelope";
import { formatCount, timeAgo, shortAddress } from "@/lib/format";
import Avatar from "@/components/Avatar";
import MediaImage from "@/components/MediaImage";
import Logo from "@/components/Logo";
import RichText from "@/components/RichText";
import { useMirrorStats } from "@/lib/mirrorStats";
import { useNostrProfiles } from "@/components/LikesSheet";
import { shortNpub } from "@/lib/nostrAuth";
import { proxiedImage, onProxyError } from "@/lib/imageProxy";
import Onboarding from "./Onboarding";
import Unlock from "./Unlock";

/**
 * Public teaser for a shared post when the visitor has no account yet. Shows the
 * author, caption and engagement (likes / comments / tips) as social proof, but
 * keeps the photo BLURRED behind a "create an account" gate. Finishing signup
 * flips auth status; the URL stayed /p/:id throughout, so the app then renders
 * the real post. This mirrors the blurred share-card the link unfurls with.
 */
function firstImageRef(body: string): string | undefined {
  const d = decodeBody(body);
  if (d.kind === "photo") return d.data.cid;
  if (d.kind === "carousel") return d.data.items[0]?.cid;
  if (d.kind === "video" || d.kind === "story") return d.data.poster;
  return undefined;
}
function captionOf(body: string): string | undefined {
  const d = decodeBody(body);
  if (d.kind === "photo" || d.kind === "carousel" || d.kind === "video") return d.data.cap;
  if (d.kind === "note") return d.data.txt;
  if (d.kind === "text") return d.text;
  return undefined;
}

export default function PostGate({ postId }: { postId: string }) {
  const { status } = useAuth();
  const [authing, setAuthing] = useState<null | "onboard" | "unlock">(null);

  // Hooks must run unconditionally — fetch the teaser data regardless.
  const { data, isLoading } = usePost(postId);
  const post = data?.post;
  const { data: stats } = usePostStats(postId);
  const { data: tips } = usePostTips(postId);
  const { data: shares } = useShareCount(postId);
  const { data: profile } = useProfile(post?.author_pubkey);
  // Likes / comments its Nostr copy got — people often arrive here from Nostr.
  const { data: mirror } = useMirrorStats(postId, post?.author_pubkey);
  const nostrComments = (mirror?.replies ?? []).slice(-3);
  const { data: nostrProfiles } = useNostrProfiles([...new Set(nostrComments.map((r) => r.pubkey))]);
  const likes = (stats?.likes ?? 0) + (mirror?.likes ?? 0);
  const comments =
    ((stats as { threadReplies?: number } | undefined)?.threadReplies ?? stats?.replies ?? 0) +
    (mirror?.threadReplies ?? 0);

  // Once they choose to sign in, hand off to the real flow (URL stays /p/:id).
  if (authing === "onboard") return <Onboarding />;
  if (authing === "unlock") return <Unlock />;

  const imgRef = post ? firstImageRef(post.body) : undefined;
  const caption = post ? captionOf(post.body) : undefined;
  // Text posts have nothing to blur: show the words, gate only the actions.
  const isText = post ? decodeBody(post.body).kind === "text" : false;
  const join = () => setAuthing(returning ? "unlock" : "onboard");
  const name = profile?.name?.trim() || (post ? shortAddress(post.author_pubkey) : "");
  const returning = status === "locked";

  return (
    <div className="min-h-screen bg-ink">
      <header className="flex items-center justify-between border-b border-ink-border px-4 py-3 pt-[calc(var(--safe-top)+0.75rem)]">
        <Logo size={28} withWordmark />
        <button
          onClick={() => setAuthing(returning ? "unlock" : "onboard")}
          className="rounded-full bg-rouge-600 px-4 py-1.5 text-sm font-semibold text-white transition hover:bg-rouge-500"
        >
          {returning ? "Unlock" : "Join RouGee"}
        </button>
      </header>

      <div className="mx-auto w-full max-w-[520px] px-4 py-6">
        {isLoading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
          </div>
        ) : !post ? (
          <div className="py-20 text-center text-sm text-ink-muted">This post couldn’t be loaded.</div>
        ) : (
          <>
            {/* Author */}
            <div className="flex items-center gap-3">
              <Avatar refUri={profile?.avatarRef} seed={post.author_pubkey} name={profile?.name} size={44} />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{name}</div>
                <div className="text-xs text-ink-muted">{timeAgo(post.created_at)}</div>
              </div>
            </div>

            {isText && caption && (
              <p className="mt-4 whitespace-pre-wrap break-words text-[15px] leading-relaxed">
                <RichText text={caption} />
              </p>
            )}

            {/* Gated media */}
            {!isText && (
            <div className="relative mt-4 overflow-hidden rounded-2xl border border-ink-border bg-ink-soft">
              {imgRef ? (
                <MediaImage
                  width={feedImageWidth()}
                  refUri={imgRef}
                  alt=""
                  className="h-[420px] w-full scale-110 select-none object-cover blur-2xl"
                />
              ) : (
                <div className="h-[420px] w-full bg-gradient-to-br from-rouge-900/40 to-ink" />
              )}
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-ink/55 px-6 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/25">
                  <Lock className="h-7 w-7 text-white" />
                </div>
                <p className="max-w-xs text-lg font-bold leading-snug text-white">
                  Make a RouGee account to view this photo
                </p>
                <button
                  onClick={() => setAuthing(returning ? "unlock" : "onboard")}
                  className="rounded-full bg-rouge-600 px-6 py-2.5 text-sm font-semibold text-white shadow-lg shadow-rouge-600/30 transition hover:bg-rouge-500"
                >
                  {returning ? "Unlock to view" : "Create free account"}
                </button>
                <p className="text-xs text-ink-muted">No email, no sign-up form — just a key that’s yours.</p>
              </div>
            </div>
            )}

            {/* Stats — social proof stays visible */}
            <div className="mt-4 flex items-center gap-6 text-sm text-ink-muted">
              <span className="flex items-center gap-1.5">
                <Heart className="h-4 w-4" /> {formatCount(likes)}
              </span>
              <span className="flex items-center gap-1.5">
                <MessageCircle className="h-4 w-4" /> {formatCount(comments)}
              </span>
              {(shares ?? 0) > 0 && (
                <span className="flex items-center gap-1.5">
                  <Share2 className="h-4 w-4" /> {formatCount(shares!)}
                </span>
              )}
              {(tips?.total ?? 0) > 0 && (
                <span className="flex items-center gap-1.5 text-amber-300">
                  <Coins className="h-4 w-4" /> {formatCount(tips!.total)} XRGE
                </span>
              )}
            </div>

            {/* Caption teaser */}
            {caption && !isText && (
              <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed">
                <span className="font-semibold">{name}</span> <span>{caption}</span>
              </p>
            )}

            {/* A few of the comments from Nostr, read-only. */}
            {nostrComments.length > 0 && (
              <div className="mt-5 space-y-3 border-t border-ink-border pt-4">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  <Globe className="h-3.5 w-3.5" /> From Nostr
                </div>
                {nostrComments.map((r) => {
                  const p = nostrProfiles?.get(r.pubkey);
                  const rname = p?.name?.trim() || shortNpub(r.pubkey);
                  return (
                    <div key={r.id} className="flex gap-2.5 text-sm">
                      {p?.picture ? (
                        <img
                          src={proxiedImage(p.picture, 28)}
                          onError={(e) => onProxyError(e.currentTarget, p.picture!)}
                          referrerPolicy="no-referrer"
                          alt=""
                          className="h-7 w-7 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <div className="shrink-0">
                          <Avatar seed={r.pubkey} name={rname} size={28} />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold">{rname}</span>{" "}
                        <span className="whitespace-pre-wrap break-words">
                          <RichText text={r.content} />
                        </span>
                        <div className="text-[10px] text-ink-muted">{timeAgo(r.created_at)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {isText && (
              <button
                onClick={join}
                className="mt-6 w-full rounded-full bg-rouge-600 py-2.5 text-sm font-semibold text-white shadow-lg shadow-rouge-600/30 transition hover:bg-rouge-500"
              >
                {returning ? "Unlock to reply" : "Join RouGee to like and reply"}
              </button>
            )}

            <p className="mt-8 text-center text-xs text-ink-muted">
              RouGee runs on RougeChain — your keys, your photos, un-deplatformable.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
