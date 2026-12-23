import { useMature } from "@/hooks/useMature";
import { Suspense, lazy, useEffect, useState } from "react";
import type { SocialPost } from "@rougechain/sdk";
import { displayWidth } from "@/lib/media";
import { proxiedImage, onProxyError } from "@/lib/imageProxy";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, Heart, Users, Grid3x3, MessageCircle, Repeat2, Globe, AtSign, Coins } from "lucide-react";
import {
  useActivity,
  usePost,
  type ActivityComment,
  type ActivityTip,
} from "@/hooks/useSocial";
import { useActivityTotals, type Total } from "@/hooks/useActivityTotals";
import { cn } from "@/lib/utils";
import { useProfile } from "@/hooks/useProfile";
import { useNostrNotifications } from "@/hooks/useNostrFeed";
import { useBskyNotifications } from "@/hooks/useBskyNotifications";
import { bskyPostRoute, bskyProfileRoute, type BskyNotification } from "@/lib/bsky";
import { useMentions, useMyHandle } from "@/hooks/useMentions";
import ClaimUsernameNudge from "@/components/ClaimUsername";
import { markNotificationsRead, type NostrNotification } from "@/lib/nostrNotifications";
import { type Mention } from "@/lib/mentions";
import { shortNpub } from "@/lib/nostrAuth";
import { decodeBody, postOptions } from "@/lib/envelope";
import { timeAgo, formatCount } from "@/lib/format";
import Avatar from "@/components/Avatar";
import MediaImage from "@/components/MediaImage";
import UserLink from "@/components/UserLink";

const StoryViewer = lazy(() => import("@/components/StoryViewer"));

export default function Activity() {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useActivity();
  const totals = useActivityTotals();
  const { items: allNotifs } = useNostrNotifications();
  // Scam/spam-bot replies are tucked away (not deleted) behind a toggle.
  const [showSpam, setShowSpam] = useState(false);
  const notifs = allNotifs.filter((n) => !n.spam);
  const spamNotifs = allNotifs.filter((n) => n.spam);
  const { items: mentions, markRead: markMentionsRead } = useMentions();
  const client = useQueryClient();
  const { items: bskyNotifs, unread: bskyUnread, markRead: markBskyRead } = useBskyNotifications();
  const otherReplies = notifs.some((n) => n.type === "reply") || bskyNotifs.some((n) => n.reason === "reply");
  // Rows that were unread when you opened the page keep their dot for this visit.
  const [bskyNew, setBskyNew] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!bskyUnread) return;
    setBskyNew((prev) => new Set([...prev, ...bskyNotifs.filter((n) => !n.isRead).map((n) => n.uri)]));
    markBskyRead();
  }, [bskyUnread, bskyNotifs, markBskyRead]);

  // useActivity advances the "followers seen" snapshot as it loads; once it has,
  // refresh the follow-unread badge so it clears.
  useEffect(() => {
    if (data) client.invalidateQueries({ queryKey: ["followUnread"] });
  }, [data, client]);

  // Opening Activity clears the unread badges.
  useEffect(() => {
    markNotificationsRead();
  }, [notifs.length]);
  useEffect(() => {
    markMentionsRead();
  }, [mentions.length, markMentionsRead]);

  return (
    <div>
      {/* The strip above it backs the see-through top bar, so rows don't show behind the logo. */}
      <header className="sticky top-[var(--top-bar-h)] z-20 border-b border-white/[0.06] bg-ink/90 px-4 py-3.5 backdrop-blur before:absolute before:inset-x-0 before:bottom-full before:h-[var(--top-bar-h)] before:bg-ink md:top-0 md:before:hidden">
        <h1 className="text-base font-semibold">{t("activity.title")}</h1>
        <p className="text-xs text-ink-muted">{t("activity.subtitle")}</p>
      </header>

      <ClaimUsernameNudge className="mx-4 mt-4" />

      {mentions.length > 0 && (
        <>
          <h2 className="flex items-center gap-1.5 px-4 pt-4 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <AtSign className="h-3.5 w-3.5" /> Mentions &amp; tags
          </h2>
          <div className="divide-y divide-ink-border/60">
            {mentions.map((m) => (
              <MentionRow key={m.postId} item={m} />
            ))}
          </div>
        </>
      )}

      {allNotifs.length > 0 && (
        <>
          <h2 className="flex items-center gap-1.5 px-4 pt-4 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <Globe className="h-3.5 w-3.5" /> Nostr
          </h2>
          <div className="divide-y divide-ink-border/60">
            {notifs.map((n) => (
              <NostrNotifRow key={n.id} item={n} />
            ))}
            {showSpam &&
              spamNotifs.map((n) => (
                <div key={n.id} className="opacity-50">
                  <NostrNotifRow item={n} />
                </div>
              ))}
          </div>
          {spamNotifs.length > 0 && (
            <button
              onClick={() => setShowSpam((v) => !v)}
              className="w-full px-4 py-2.5 text-left text-xs text-ink-muted hover:text-white"
            >
              {showSpam
                ? "Hide likely spam"
                : `${spamNotifs.length} hidden as likely spam · Show`}
            </button>
          )}
        </>
      )}


      {bskyNotifs.length > 0 && (
        <>
          <h2 className="flex items-center gap-1.5 px-4 pt-4 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            <Globe className="h-3.5 w-3.5" /> Bluesky
          </h2>
          <div className="divide-y divide-ink-border/60" data-testid="bsky-notifs">
            {bskyNotifs.slice(0, 30).map((n) => (
              <BskyNotifRow key={n.uri} item={n} fresh={bskyNew.has(n.uri)} />
            ))}
          </div>
        </>
      )}

      <div className="grid grid-cols-2 gap-2 p-4 sm:grid-cols-4">
        <Stat icon={<Coins className="h-4 w-4" />} label={t("activity.statTipped")} total={totals.tips} />
        <Stat icon={<Heart className="h-4 w-4" />} label={t("activity.statLikes")} total={totals.likes} />
        <Stat icon={<Users className="h-4 w-4" />} label={t("activity.statFollowers")} total={totals.followers} />
        <Stat icon={<Grid3x3 className="h-4 w-4" />} label={t("activity.statPosts")} total={totals.posts} />
      </div>

      {isLoading && (
        <div className="flex justify-center py-16">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
        </div>
      )}

      {isError && (
        <div className="py-16 text-center text-sm text-ink-muted">
          {t("activity.loadError")}
        </div>
      )}

      {data && (
        <>
          {/* New followers */}
          {data.newFollowers.length > 0 && (
            <>
              <h2 className="px-4 pt-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                {t("activity.newFollowers")}
              </h2>
              <div className="divide-y divide-ink-border/60">
                {data.newFollowers.map((pk) => (
                  <FollowerRow key={pk} pubkey={pk} />
                ))}
              </div>
            </>
          )}

          {/* Tips */}
          {data.tips.length > 0 && (
            <>
              <h2 className="px-4 pt-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                {t("activity.recentTips")}
              </h2>
              <div className="divide-y divide-ink-border/60">
                {data.tips.map((tip) => (
                  <TipRow key={tip.from + tip.at} item={tip} />
                ))}
              </div>
            </>
          )}

          {/* Comments (RouGee's; replies from other networks are listed above) */}
          {(data.comments.length > 0 || !otherReplies) && (
            <>
          <h2 className="px-4 pt-4 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            {t("activity.recentComments")}
          </h2>
          {data.comments.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-14 text-center text-sm text-ink-muted">
              <MessageCircle className="h-8 w-8" />
              {t("activity.noComments")}
            </div>
          ) : (
            <div className="divide-y divide-ink-border/60">
              {data.comments.map((c) => (
                <CommentRow key={c.comment.id} item={c} />
              ))}
            </div>
          )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function Stat({
  icon,
  label,
  total,
}: {
  icon: React.ReactNode;
  label: string;
  total: Total;
}) {
  return (
    <div className="card flex flex-col items-center gap-1 py-3">
      <span className="text-rouge-400">{icon}</span>
      <span className={cn("text-lg font-bold", total.loading && "animate-pulse")}>
        {total.parts.length ? formatCount(total.value) : total.loading ? "…" : "–"}
      </span>
      <span className="text-xs text-ink-muted">{label}</span>
      <span className="px-2 text-center text-[11px] leading-snug text-ink-muted">
        {total.parts.map((p, i) => (
          <span key={p.name}>
            {i > 0 && " · "}
            <span className="whitespace-nowrap">{`${p.name} ${formatCount(p.value)}`}</span>
          </span>
        ))}
      </span>
    </div>
  );
}

/** Thumbnail cid for a post, if it has visual media. */
function postThumb(post: { body: string }): string | undefined {
  const decoded = decodeBody(post.body);
  return decoded.kind === "photo"
    ? decoded.data.cid
    : decoded.kind === "video"
      ? decoded.data.poster
      : decoded.kind === "carousel"
        ? decoded.data.items[0]?.cid
        : undefined;
}

function NostrNotifRow({ item }: { item: NostrNotification }) {
  const name = item.profile?.name?.trim() || shortNpub(item.fromPubkey);
  // What was reacted to: a post (kind 1), the app listing (31990), etc.
  const what =
    item.targetIsReply
      ? "your comment"
      : item.targetKind === undefined || item.targetKind === 1
      ? "your post"
      : item.targetKind === 31990
        ? "your app listing"
        : item.targetKind === 0
          ? "your profile"
          : "your note";
  const verb =
    item.type === "like"
      ? item.emoji
        ? `reacted ${item.emoji} to ${what}`
        : `liked ${what}`
      : item.type === "repost"
        ? `reposted ${what}`
        : `replied to ${what}:`;
  const Icon = item.type === "like" ? Heart : item.type === "repost" ? Repeat2 : MessageCircle;
  const tone =
    item.type === "like" ? "text-rose-400" : item.type === "repost" ? "text-emerald-400" : "text-sky-400";
  // Open the post that was liked/reposted/replied to when we know it; otherwise
  // fall back to the sender's profile.
  // (Only notes open in Rougee; anything else goes to the sender's profile.)
  const to =
    item.targetEventId && (item.targetKind === undefined || item.targetKind === 1)
      ? // Replies open the conversation (your note with its replies shown).
        `/n/${item.targetEventId}${item.type === "reply" ? "?replies=1" : ""}`
      : `/nostr/${item.fromPubkey}`;
  return (
    <Link
      to={to}
      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
    >
      <div className="relative shrink-0">
        {item.profile?.picture ? (
          <img src={proxiedImage(item.profile.picture, 36)} onError={(e) => onProxyError(e.currentTarget, item.profile!.picture!)} alt="" loading="lazy" className="h-9 w-9 rounded-full object-cover" />
        ) : (
          <Avatar seed={item.fromPubkey} name={name} size={38} />
        )}
        <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-ink p-0.5">
          <Icon className={`h-3.5 w-3.5 ${tone}`} />
        </span>
      </div>
      <div className="min-w-0 flex-1 leading-snug">
        <p className="truncate text-sm">
          <span className="font-semibold">{name}</span>{" "}
          <span className="text-ink-muted">{verb}</span>
          {item.content ? <span className="text-ink-muted"> {item.content}</span> : null}
        </p>
        <span className="text-xs text-ink-muted">{timeAgo(item.created_at)}</span>
      </div>
    </Link>
  );
}

function BskyNotifRow({ item, fresh }: { item: BskyNotification; fresh: boolean }) {
  const a = item.author;
  const name = a.displayName?.trim() || `@${a.handle}`;
  const r = item.reason;
  const verb =
    r === "like"
      ? "liked your post"
      : r === "repost"
        ? "reposted your post"
        : r === "follow"
          ? "followed you"
          : r === "mention"
            ? "mentioned you:"
            : r === "quote"
              ? "quoted your post:"
              : "replied to you:";
  const Icon = r === "like" ? Heart : r === "repost" ? Repeat2 : r === "follow" ? Users : r === "mention" ? AtSign : MessageCircle;
  const tone =
    r === "like" ? "text-rose-400" : r === "repost" ? "text-emerald-400" : r === "follow" ? "text-rouge-400" : "text-sky-400";
  // Replies, mentions and quotes open their post; likes and reposts open yours.
  const to =
    r === "follow"
      ? bskyProfileRoute(a)
      : r === "like" || r === "repost"
        ? item.reasonSubject
          ? bskyPostRoute(item.reasonSubject)
          : bskyProfileRoute(a)
        : bskyPostRoute(item.uri);
  const text = r === "mention" || r === "quote" || r === "reply" ? item.record?.text : undefined;
  return (
    <Link to={to} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5">
      <div className="relative shrink-0">
        <Avatar refUri={a.avatar} seed={a.did} name={name} size={38} />
        <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-ink p-0.5">
          <Icon className={`h-3.5 w-3.5 ${tone}`} />
        </span>
      </div>
      <div className="min-w-0 flex-1 leading-snug">
        <p className="truncate text-sm">
          <span className="font-semibold">{name}</span> <span className="text-ink-muted">{verb}</span>
          {text ? <span className="text-ink-muted"> {text}</span> : null}
        </p>
        <span className="text-xs text-ink-muted">{timeAgo(Math.floor(new Date(item.indexedAt).getTime() / 1000))}</span>
      </div>
      {fresh && <span className="h-2 w-2 shrink-0 rounded-full bg-rouge-500" />}
    </Link>
  );
}

function MentionRow({ item }: { item: Mention }) {
  const { data: profile } = useProfile(item.from);
  // Stories mention people too (caption @mentions + "Tag people"); open those
  // in the story viewer instead of the post page.
  const { data: postRes } = usePost(item.postId);
  const post = (postRes as { post?: SocialPost } | undefined)?.post;
  const decoded = post ? decodeBody(post.body) : null;
  const isStory = decoded?.kind === "story";
  const { data: myHandle } = useMyHandle();
  const me = (myHandle ?? "").toLowerCase();
  const taggedList = !decoded
    ? []
    : decoded.kind === "story"
      ? ((decoded.data as { tags?: string[] }).tags ?? []).map((h) => h.replace(/^@/, "").toLowerCase())
      : postOptions(decoded).tags;
  const tagged = Boolean(me) && taggedList.includes(me);
  const [viewing, setViewing] = useState(false);

  const inner = (
    <>
      <div className="relative shrink-0">
        <Avatar refUri={profile?.avatarRef} seed={item.from} name={profile?.name} size={38} />
        <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-ink p-0.5">
          <AtSign className="h-3.5 w-3.5 text-rouge-400" />
        </span>
      </div>
      <div className="min-w-0 flex-1 leading-snug">
        <p className="truncate text-sm">
          <UserLink pubkey={item.from} className="font-semibold" />{" "}
          <span className="text-ink-muted">
            {tagged
              ? isStory
                ? "tagged you in their story"
                : "tagged you in a post"
              : isStory
                ? "mentioned you in their story"
                : "mentioned you in a post"}
          </span>
        </p>
        <span className="text-xs text-ink-muted">{timeAgo(item.at)}</span>
      </div>
    </>
  );

  if (isStory && post) {
    return (
      <>
        <div
          role="button"
          tabIndex={0}
          onClick={() => setViewing(true)}
          onKeyDown={(e) => e.key === "Enter" && setViewing(true)}
          className="flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
        >
          {inner}
        </div>
        {viewing && (
          <Suspense fallback={null}>
            <StoryViewer
              groups={[{ pubkey: post.author_pubkey, stories: [post], latest: 0 }]}
              startGroupIndex={0}
              onClose={() => setViewing(false)}
            />
          </Suspense>
        )}
      </>
    );
  }

  return (
    <Link
      to={`/p/${item.postId}`}
      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
    >
      {inner}
    </Link>
  );
}

function FollowerRow({ pubkey }: { pubkey: string }) {
  const { t } = useTranslation();
  const { data: profile } = useProfile(pubkey);
  return (
    <Link
      to={profile?.address ? `/u/${profile.address}` : "#"}
      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
    >
      <Avatar refUri={profile?.avatarRef} seed={pubkey} name={profile?.name} size={38} />
      <div className="min-w-0 flex-1 leading-snug">
        <p className="truncate text-sm">
          <UserLink pubkey={pubkey} className="font-semibold" />{" "}
          <span className="text-ink-muted">{t("activity.startedFollowing")}</span>
        </p>
      </div>
    </Link>
  );
}

function TipRow({ item }: { item: ActivityTip }) {
  const { t } = useTranslation();
  const { data: profile } = useProfile(item.from);
  const { blurred } = useMature(item.post);
  const thumb = blurred ? undefined : postThumb(item.post);
  return (
    <Link
      to={`/p/${item.post.id}`}
      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
    >
      <Avatar refUri={profile?.avatarRef} seed={item.from} name={profile?.name} size={38} />
      <div className="min-w-0 flex-1 leading-snug">
        <p className="truncate text-sm">
          <UserLink pubkey={item.from} className="font-semibold" />{" "}
          <span className="text-ink-muted">{t("activity.tippedVerb")}</span>{" "}
          <span className="font-semibold text-amber-300">{formatCount(item.amount)} XRGE</span>
        </p>
        <span className="text-xs text-ink-muted">{timeAgo(item.at)}</span>
      </div>
      {thumb ? (
        <MediaImage refUri={thumb} width={displayWidth(44)} alt="" className="h-11 w-11 shrink-0 rounded object-cover" />
      ) : (
        <div className="h-11 w-11 shrink-0 rounded bg-ink-soft" />
      )}
    </Link>
  );
}

function CommentRow({ item }: { item: ActivityComment }) {
  const { t } = useTranslation();
  const { data: profile } = useProfile(item.comment.author_pubkey);
  const { blurred } = useMature(item.post);
  const thumb = blurred ? undefined : postThumb(item.post);

  return (
    <Link
      to={`/p/${item.post.id}`}
      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/5"
    >
      <Avatar
        refUri={profile?.avatarRef}
        seed={item.comment.author_pubkey}
        name={profile?.name}
        size={38}
      />
      <div className="min-w-0 flex-1 leading-snug">
        <p className="truncate text-sm">
          <UserLink pubkey={item.comment.author_pubkey} className="font-semibold" />{" "}
          <span className="text-ink-muted">{t("activity.commented")}</span> {item.comment.body}
        </p>
        <span className="text-xs text-ink-muted">{timeAgo(item.comment.created_at)}</span>
      </div>
      {thumb ? (
        <MediaImage refUri={thumb} width={displayWidth(44)} alt="" className="h-11 w-11 shrink-0 rounded object-cover" />
      ) : (
        <div className="h-11 w-11 shrink-0 rounded bg-ink-soft" />
      )}
    </Link>
  );
}
