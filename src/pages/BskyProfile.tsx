import { useEffect, useMemo, useRef, useState } from "react";
import { safeDecode } from "@/lib/uri";
import { useNavigate, useParams } from "react-router-dom";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2,
  AlignLeft,
  ArrowLeft,
  Ban,
  Clapperboard,
  Cloud,
  EyeOff,
  Grid3x3,
  Layers,
  Loader2,
  MoreHorizontal,
  Play,
  Send,
  UserX,
} from "lucide-react";
import { shareLink } from "@/lib/internalLinks";
import * as bsky from "@/lib/bsky";
import SmartLink from "@/components/SmartLink";
import type { AuthorFilter, BskyFeedItem, BskyPostView, BskyProfileView } from "@/lib/bsky";
import { bskyPosts, bskyToFeedPost } from "@/lib/bskyFeed";
import { useReelSource } from "@/hooks/useReelSource";
import type { More } from "@/hooks/useMore";
import { bskyConvoRoute, convoForMember } from "@/lib/bskyChat";
import { hideBskyAuthor, toBskyReel } from "@/hooks/useBskyReels";
import { useDmsEnabled } from "@/hooks/useDmsEnabled";
import { useAdultMode } from "@/lib/contentPrefs";
import { openReelViewer } from "@/lib/reelViewer";
import { formatCount } from "@/lib/format";
import { useAuth } from "@/store/auth";
import { cn } from "@/lib/utils";
import Avatar from "@/components/Avatar";
import { AddToFeedButton } from "@/components/CustomFeeds";
import FeedList from "@/components/FeedList";
import Modal from "@/components/Modal";
import { useToast } from "@/components/Toast";
import { ConnectBskyPrompt } from "@/components/BskyReelItem";

type Tab = "grid" | "posts" | "videos";
const FILTER: Record<Tab, AuthorFilter> = {
  grid: "posts_with_media",
  posts: "posts_no_replies",
  videos: "posts_with_video",
};

/**
 * A Bluesky account's profile inside RouGee — Instagram layout: header with
 * counts, bio and Follow / Message, then a photo grid, their posts, and their
 * videos. Reached by tapping any Bluesky name, avatar or @mention in the app.
 */
export default function BskyProfile() {
  const { actor: raw = "" } = useParams<{ actor: string }>();
  const actor = safeDecode(raw);
  const navigate = useNavigate();
  const { address } = useAuth();
  const owner = address || "anon";
  const session = bsky.useBskySession(owner);
  const { toast } = useToast();
  const qc = useQueryClient();
  const dmsEnabled = useDmsEnabled();
  const [tab, setTab] = useState<Tab>("grid");
  const [connect, setConnect] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);

  const profileKey = ["bsky-profile", actor, session?.did ?? ""];
  const prof = useQuery({
    queryKey: profileKey,
    queryFn: () => bsky.getProfileView(owner, actor),
    enabled: !!actor,
    staleTime: 60_000,
    retry: 1,
  });
  const p = prof.data;
  const patch = (x: Partial<BskyProfileView>) =>
    qc.setQueryData<BskyProfileView>(profileKey, (c) => (c ? { ...c, ...x } : c));

  const name = p?.displayName?.trim() || p?.handle || actor;
  const isMe = !!(session && p && session.did === p.did);
  const blocking = p?.viewer?.blocking;
  const blockedBy = p?.viewer?.blockedBy;
  const following = p?.viewer?.following;

  const need = (what: string) => {
    if (session) return false;
    setConnect(what);
    return true;
  };

  const toggleFollow = async () => {
    if (!p || busy || need("follow people on Bluesky")) return;
    setBusy(true);
    try {
      if (following) {
        await bsky.unfollow(owner, following);
        patch({ viewer: { ...p.viewer, following: undefined }, followersCount: Math.max(0, (p.followersCount ?? 1) - 1) });
      } else {
        const r = await bsky.follow(owner, p.did);
        patch({ viewer: { ...p.viewer, following: r.uri }, followersCount: (p.followersCount ?? 0) + 1 });
        toast(`Following @${p.handle}`, "success");
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't update follow", "error");
    } finally {
      setBusy(false);
    }
  };

  const message = async () => {
    if (!p || need("message people on Bluesky")) return;
    try {
      const convo = await convoForMember(owner, p.did);
      navigate(bskyConvoRoute(convo.id));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't open a chat.", "error");
    }
  };

  const toggleBlock = async () => {
    setMenu(false);
    if (!p || need("block people on Bluesky")) return;
    try {
      if (blocking) {
        await bsky.unblock(owner, blocking);
        patch({ viewer: { ...p.viewer, blocking: undefined } });
        toast(`Unblocked @${p.handle}`, "success");
      } else {
        const r = await bsky.block(owner, p.did);
        patch({ viewer: { ...p.viewer, blocking: r.uri, following: undefined } });
        toast(`Blocked @${p.handle}`, "success");
      }
      qc.invalidateQueries({ queryKey: ["bsky-author", actor] });
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't update block", "error");
    }
  };

  const hide = () => {
    setMenu(false);
    if (!p) return;
    hideBskyAuthor(p.did);
    setHidden(true);
    toast(`You won't see @${p.handle} in your feeds`, "success");
  };

  return (
    <div className="pb-[calc(var(--bottom-nav-h,0px)+1rem)]">
      <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/[0.06] bg-black/60 px-4 py-3 backdrop-blur backdrop-saturate-[1.8]">
        <button
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/"))}
          aria-label="Back"
          className="text-ink-muted hover:text-white"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <span className="truncate font-semibold">{p ? `@${p.handle}` : actor}</span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-sky-500/40 px-1.5 py-px text-[10px] text-sky-300">
          <Cloud className="h-2.5 w-2.5" /> Bluesky
        </span>
        <div className="relative ml-auto">
          <button onClick={() => setMenu((m) => !m)} aria-label="More" className="text-ink-muted hover:text-white">
            <MoreHorizontal className="h-5 w-5" />
          </button>
          {menu && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
              <div className="glass absolute right-0 z-20 mt-1 w-56 overflow-hidden rounded-xl" role="menu">
                {!isMe && p && (
                  <button className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5" onClick={hide}>
                    <UserX className="h-4 w-4" /> Don't show in my feeds
                  </button>
                )}
                {!isMe && p && (
                  <button
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm text-rouge-400 hover:bg-white/5"
                    onClick={toggleBlock}
                  >
                    <Ban className="h-4 w-4" /> {blocking ? "Unblock" : "Block"} @{p.handle}
                  </button>
                )}
                <button
              className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              onClick={() => {
                setMenu(false);
                navigator.clipboard?.writeText(shareLink(bsky.bskyProfileRoute(p ?? { handle: actor }))).then(
                  () => toast("Link copied", "success"),
                  () => toast("Couldn't copy the link", "error"),
                );
              }}
            >
              <Link2 className="h-4 w-4" /> Copy link
            </button>
              </div>
            </>
          )}
        </div>
      </div>

      {prof.isLoading ? (
        <div className="flex justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-ink-muted" />
        </div>
      ) : prof.isError || !p ? (
        <div className="px-6 py-20 text-center">
          <p className="font-semibold">Couldn't find this Bluesky account</p>
          <p className="mt-1 text-sm text-ink-muted">It may have been deleted or the handle changed.</p>
        </div>
      ) : (
        <>
          {p.banner && <img src={p.banner} alt="" className="h-28 w-full object-cover sm:h-40" />}

          <div className="px-4 pb-4 pt-5">
            <div className="flex items-center gap-5">
              <div className="shrink-0 rounded-full p-0.5 ring-2 ring-sky-500/40">
                <Avatar refUri={p.avatar} seed={p.did} name={name} size={84} />
              </div>
              <div className="flex flex-1 justify-around text-center">
                <Stat label="posts" value={p.postsCount} />
                <Stat label="followers" value={p.followersCount} />
                <Stat label="following" value={p.followsCount} />
              </div>
            </div>

            <div className="mt-3">
              <div className="font-semibold">{name}</div>
              <div className="text-sm text-ink-muted">@{p.handle}</div>
              {p.description && <Bio text={p.description} />}
            </div>

            {!isMe && (
              <div className="mt-4 flex gap-2">
                <button
                  onClick={toggleFollow}
                  disabled={busy || !!blocking || !!blockedBy}
                  className={cn(
                    "flex h-10 flex-1 items-center justify-center rounded-xl text-sm font-semibold transition disabled:opacity-50",
                    following ? "bg-ink-soft text-white hover:bg-ink-border" : "bg-sky-600 text-white hover:bg-sky-500",
                  )}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : following ? "Following" : "Follow"}
                </button>
                {dmsEnabled && address && !blocking && !blockedBy && (
                  <button
                    onClick={message}
                    className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-ink-soft text-sm font-semibold hover:bg-ink-border"
                  >
                    <Send className="h-4 w-4" /> Message
                  </button>
                )}
                {!blocking && !blockedBy && (
                  <AddToFeedButton
                    member={{ id: p.did, network: "bsky", name: `@${p.handle}` }}
                    label
                    className="flex h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-ink-soft px-2 text-sm font-semibold hover:bg-ink-border"
                  />
                )}
              </div>
            )}
            {hidden && (
              <p className="mt-3 flex items-center gap-1.5 text-xs text-ink-muted">
                <EyeOff className="h-3.5 w-3.5" /> Hidden from your feeds. You can still visit this profile.
              </p>
            )}
          </div>

          {blocking || blockedBy ? (
            <div className="border-t border-ink-border px-6 py-16 text-center">
              <Ban className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
              <p className="text-sm font-semibold">{blocking ? "You blocked this account" : "This account blocked you"}</p>
              <p className="mt-1 text-sm text-ink-muted">Their posts aren't shown.</p>
            </div>
          ) : (
            <>
              <div className="flex border-t border-ink-border">
                <TabButton active={tab === "grid"} onClick={() => setTab("grid")} icon={Grid3x3} label="Photos" />
                <TabButton active={tab === "posts"} onClick={() => setTab("posts")} icon={AlignLeft} label="Posts" />
                <TabButton active={tab === "videos"} onClick={() => setTab("videos")} icon={Clapperboard} label="Videos" />
              </div>
              <AuthorFeed key={tab} owner={owner} actor={p.did} tab={tab} />
            </>
          )}
        </>
      )}

      {connect && <ConnectBskyPrompt what={connect} onClose={() => setConnect(null)} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value?: number }) {
  return (
    <div>
      <div className="font-semibold">{formatCount(value ?? 0)}</div>
      <div className="text-xs text-ink-muted">{label}</div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Grid3x3;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      className={cn(
        "flex flex-1 items-center justify-center border-t-2 py-3 transition-colors",
        active ? "border-white text-white" : "border-transparent text-ink-muted hover:text-white",
      )}
    >
      <Icon className="h-5 w-5" />
    </button>
  );
}

/** Bio with tappable links (Bluesky bios are plain text). */
function Bio({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+|(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s]*)/gi);
  return (
    <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">
      {parts.map((s, i) =>
        i % 2 === 1 ? (
          <SmartLink
            key={i}
            href={/^https?:/i.test(s) ? s : `https://${s}`}
            rel="noopener noreferrer nofollow"
            className="text-sky-400 hover:underline"
          >
            {s.replace(/^https?:\/\//, "")}
          </SmartLink>
        ) : (
          <span key={i}>{s}</span>
        ),
      )}
    </p>
  );
}

/* ---------------- posts / grid ---------------- */

function useAuthorPosts(owner: string, actor: string, tab: Tab) {
  return useInfiniteQuery({
    queryKey: ["bsky-author", actor, tab, owner],
    queryFn: ({ pageParam }) => bsky.getAuthorFeed(owner, actor, FILTER[tab], pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.cursor || undefined,
    staleTime: 60_000,
  });
}

function AuthorFeed({ owner, actor, tab }: { owner: string; actor: string; tab: Tab }) {
  const q = useAuthorPosts(owner, actor, tab);
  const hiding = useAdultMode() === "hide";
  const items = useMemo<BskyFeedItem[]>(() => q.data?.pages.flatMap((pg) => pg.feed) ?? [], [q.data]);
  // Their own posts only (no reposts of other people), minus replies/removed.
  const own = useMemo(() => items.filter((it) => it.post.author.did === actor && !it.reason), [items, actor]);
  const more: More = { hasMore: q.hasNextPage && !q.isFetchNextPageError, busy: q.isFetchingNextPage, loadMore: () => void q.fetchNextPage() };
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
      },
      { rootMargin: "800px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [q]);

  let body: React.ReactNode;
  if (q.isLoading) {
    body = (
      <div className="flex justify-center py-16">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
      </div>
    );
  } else if (q.isError) {
    body = <p className="px-6 py-16 text-center text-sm text-ink-muted">Couldn't load posts. Pull to try again.</p>;
  } else if (tab === "posts") {
    const posts = bskyPosts(own);
    body = posts.length ? (
      <FeedList reelQueue posts={posts} more={more} isLoading={false} />
    ) : (
      <p className="px-6 py-16 text-center text-sm text-ink-muted">No posts yet.</p>
    );
  } else {
    const media = own
      .map((it) => it.post)
      .filter((p) => thumbOf(p) && bsky.classify(p) !== "hidden" && !(hiding && bsky.classify(p) === "adult"));
    body = media.length ? (
      <Grid posts={media} more={more} tall={tab === "videos"} />
    ) : (
      <p className="px-6 py-16 text-center text-sm text-ink-muted">
        {tab === "videos" ? "No videos yet." : "No photos yet."}
      </p>
    );
  }

  return (
    <div>
      {body}
      <div ref={sentinel} />
      {q.isFetchingNextPage && (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
        </div>
      )}
    </div>
  );
}

/** The first image (or video frame) of a post, and what kind of post it is. */
function thumbOf(p: BskyPostView): { src: string; video: boolean; multi: boolean } | null {
  type E = Record<string, unknown> & { $type?: string };
  const pick = (e?: E): { src: string; video: boolean; multi: boolean } | null => {
    const t = e?.$type ?? "";
    if (t.startsWith("app.bsky.embed.images")) {
      const imgs = (e as { images?: { thumb?: string }[] }).images ?? [];
      return imgs[0]?.thumb ? { src: imgs[0].thumb, video: false, multi: imgs.length > 1 } : null;
    }
    if (t.startsWith("app.bsky.embed.gallery")) {
      const items = (e as { items?: { thumbnail?: string; fullsize?: string }[] }).items ?? [];
      const src = items[0]?.thumbnail || items[0]?.fullsize;
      return src ? { src, video: false, multi: items.length > 1 } : null;
    }
    if (t.startsWith("app.bsky.embed.video")) {
      const th = (e as { thumbnail?: string }).thumbnail;
      return th ? { src: th, video: true, multi: false } : null;
    }
    if (t.startsWith("app.bsky.embed.recordWithMedia")) return pick((e as { media?: E }).media);
    return null;
  };
  return pick(p.embed as E | undefined);
}

function Grid({ posts, tall, more }: { posts: BskyPostView[]; tall: boolean; more: More }) {
  const source = useReelSource(useMemo(() => posts.map(bskyToFeedPost), [posts]), more);
  const adultMode = useAdultMode();
  const [open, setOpen] = useState<BskyPostView | null>(null);
  const openPost = (p: BskyPostView, el: HTMLElement) => {
    const reel = toBskyReel(p);
    if (reel) {
      openReelViewer({ item: { type: "bsky", reel }, source, rect: el.getBoundingClientRect(), snapshot: reel.thumb });
      return;
    }
    setOpen(p);
  };
  return (
    <>
      <div className="grid grid-cols-3 gap-0.5 p-0.5" data-testid="bsky-grid">
        {posts.map((p) => {
          const th = thumbOf(p)!;
          const blur = adultMode !== "show" && bsky.classify(p) === "adult";
          return (
            <button
              key={p.uri}
              onClick={(e) => openPost(p, e.currentTarget)}
              className={cn("relative overflow-hidden bg-ink-soft", tall ? "aspect-[9/16]" : "aspect-square")}
            >
              <img
                src={th.src}
                alt=""
                loading="lazy"
                className={cn("h-full w-full object-cover", blur && "scale-110 blur-xl")}
              />
              {blur && (
                <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold text-white/90">
                  Sensitive
                </span>
              )}
              {th.video && <Play className="absolute right-1.5 top-1.5 h-4 w-4 fill-white text-white drop-shadow" />}
              {th.multi && <Layers className="absolute right-1.5 top-1.5 h-4 w-4 text-white drop-shadow" />}
            </button>
          );
        })}
      </div>
      {open && (
        <Modal onClose={() => setOpen(null)} title="Post" maxWidth="max-w-lg">
          <div className="-mx-4 -mb-4 max-h-[75vh] overflow-y-auto">
            <FeedList posts={bskyPosts([open])} isLoading={false} />
          </div>
        </Modal>
      )}
    </>
  );
}
