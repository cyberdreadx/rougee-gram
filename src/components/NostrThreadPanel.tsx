import { ShowOnScroll } from "@/components/ShowOnScroll";
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowUp, Loader2 } from "lucide-react";
import { useScrollToSent } from "@/hooks/useFreshComments";
import { useCommentOrder, useNostrLikeCounts } from "@/hooks/useCommentOrder";
import { useNoteThread } from "@/hooks/useNostrFeed";
import { useAuth } from "@/store/auth";
import { useMyProfile } from "@/hooks/useProfile";
import { looksAdultText } from "@/lib/nostrReels";
import { useAdultMode } from "@/lib/contentPrefs";
import { resolveMediaUrl } from "@/lib/media";
import { buildReply, publishEvent, shortNpub } from "@/lib/nostrAuth";
import { isLikelySpam } from "@/lib/spam";
import { proxiedImage, onProxyError } from "@/lib/imageProxy";
import { timeAgo, shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";
import Avatar from "./Avatar";
import { ReplyImages, ReplyMediaButtons, ReplyMediaPreview } from "./ReplyMediaTools";
import { textWithout, withNostrMedia, type ReplyAttachment } from "@/lib/replyMedia";
import { imagesOf } from "@/lib/nostrFeed";
import { useToast } from "./Toast";
import RichText from "./RichText";

/**
 * A Nostr note's replies with a composer pinned at the bottom — the body of
 * the comments sheet for Nostr reels. Replies you send show instantly.
 */
export default function NostrThreadPanel({ eventId, authorPubkey }: { eventId: string; authorPubkey: string }) {
  const { t } = useTranslation();
  const { address } = useAuth();
  const myProfile = useMyProfile();
  const { replies, profiles } = useNoteThread(eventId, true);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [mine, setMine] = useState<
    { id: string; content: string; created_at: number; realId?: string; images?: string[] }[]
  >([]);
  const [att, setAtt] = useState<ReplyAttachment | null>(null);
  const { toast } = useToast();
  const list = useRef<HTMLDivElement>(null);
  useScrollToSent(list, mine.at(-1)?.id);

  const hiding = useAdultMode() === "hide";
  const rows = useMemo(() => {
    const real = new Set(replies.map((r) => r.id));
    return [
      ...replies
        .filter((r) => !isLikelySpam({ content: r.content, name: profiles.get(r.pubkey)?.name }))
        .filter((r) => !hiding || !looksAdultText(r.content))
        .map((r) => {
          const images = imagesOf(r);
          return { id: r.id, pubkey: r.pubkey, content: textWithout(r.content, images), created_at: r.created_at, images };
        }),
      ...mine
        .filter((m) => !m.realId || !real.has(m.realId))
        .map((m) => ({ ...m, pubkey: "", images: m.images ?? [] })),
    ];
  }, [replies, profiles, mine, hiding]);
  const likes = useNostrLikeCounts(replies.map((r) => r.id));
  const { ordered } = useCommentOrder(
    rows,
    (r) => ({
      id: r.id,
      at: r.created_at * 1000,
      likes: likes.get(r.id) ?? 0,
      known: likes.has(r.id),
      mine: mine.some((m) => m.id === r.id || m.realId === r.id),
    }),
    2500,
  );

  async function send() {
    const body = text.trim();
    if ((!body && !att) || sending) return;
    setSending(true);
    const tempId = `temp-${Date.now()}`;
    const media = att;
    const shown = media ? [media.kind === "image" ? media.preview : media.url] : [];
    setMine((p) => [...p, { id: tempId, content: body, created_at: Math.floor(Date.now() / 1000), images: shown }]);
    setText("");
    setAtt(null);
    try {
      let picture: string | undefined;
      try {
        if (myProfile?.avatarRef) picture = (await resolveMediaUrl(myProfile.avatarRef)) ?? undefined;
      } catch {
        /* optional */
      }
      const tpl = await withNostrMedia(buildReply({ id: eventId, pubkey: authorPubkey }, body), media);
      const ev = await publishEvent(address || "anon", tpl, {
        name: myProfile?.name?.trim() || (address ? shortAddress(address) : undefined),
        picture,
      });
      setMine((p) => p.map((m) => (m.id === tempId ? { ...m, realId: ev.id } : m)));
    } catch (e) {
      setMine((p) => p.filter((m) => m.id !== tempId));
      setText(body);
      setAtt(media);
      if (media) toast(e instanceof Error ? e.message : "Couldn't send", "error");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
        {rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-ink-muted">{t("post.noComments")}</p>
        ) : (
          <div className="flex flex-col gap-4">
            <ShowOnScroll items={ordered} render={(r) => {
              const you = !r.pubkey;
              const p = you ? undefined : profiles.get(r.pubkey);
              const name = you ? t("create.you", "You") : p?.name?.trim() || shortNpub(r.pubkey);
              return (
                <div key={r.id} data-comment={r.id} className="flex gap-2.5 text-sm">
                  <Link to={you ? "#" : `/nostr/${r.pubkey}`} className="shrink-0">
                    {p?.picture ? (
                      <img
                        src={proxiedImage(p.picture, 32)}
                        alt=""
                        loading="lazy"
                        onError={(e) => onProxyError(e.currentTarget, p.picture!)}
                        className="h-8 w-8 rounded-full object-cover"
                      />
                    ) : (
                      <Avatar refUri={you ? myProfile?.avatarRef : undefined} seed={r.pubkey || address || "you"} name={name} size={32} />
                    )}
                  </Link>
                  <div className="min-w-0 flex-1">
                    <span className="font-semibold">{name}</span>{" "}
                    <span className="text-[11px] text-ink-muted">{timeAgo(r.created_at)}</span>
                    <div className="whitespace-pre-wrap break-words">
                      <RichText text={r.content} />
                    </div>
                    <ReplyImages urls={r.images} />
                  </div>
                </div>
              );
            }} />
          </div>
        )}
      </div>
      <div className="shrink-0 px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] pt-2">
        <ReplyMediaPreview value={att} onRemove={() => setAtt(null)} className="mb-2 ml-3" />
        <div className="liquid-lens flex items-center gap-1 rounded-full py-1.5 pl-4 pr-1.5">
          <input
            className="min-w-0 flex-1 bg-transparent py-1.5 text-[15px] text-white placeholder:text-white/50 focus:outline-none"
            placeholder={t("post.postReply", "Post your reply")}
            value={text}
            maxLength={500}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            autoCapitalize="sentences"
          />
          <ReplyMediaButtons value={att} onChange={setAtt} disabled={sending} />
          <button
            onClick={send}
            disabled={sending || (!text.trim() && !att)}
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white transition-all active:scale-90",
              text.trim() || att ? "bg-rouge-600" : "bg-white/[0.1] text-white/40",
            )}
            aria-label={t("post.postComment")}
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-5 w-5" strokeWidth={2.5} />}
          </button>
        </div>
      </div>
    </>
  );
}
