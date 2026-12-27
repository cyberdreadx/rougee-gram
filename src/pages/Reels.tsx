import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { primeVideo } from "@/lib/reelPrime";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Heart, MessageCircle, Repeat2, Volume2, VolumeX, Pause, Film, Music2, Rocket, ExternalLink, UserRound, Users } from "lucide-react";
import type { SocialPost } from "@rougechain/sdk";
import {
  useGlobalTimeline,
  useFollowingFeed,
  usePostStats,
  useToggleLike,
  useToggleRepost,
  qk,
} from "@/hooks/useSocial";
import type { QueryClient } from "@tanstack/react-query";
import { resolveMediaUrl } from "@/lib/media";
import { warmHls } from "@/lib/hlsWarm";
import { useProfile } from "@/hooks/useProfile";
import { useSponsoredPosts } from "@/hooks/usePromote";
import { recordImpression } from "@/lib/promote";
import { useAuth } from "@/store/auth";
import { useToast } from "@/components/Toast";
import { useTapGestures } from "@/hooks/useTapGestures";
import { useTrackSync } from "@/hooks/useTrackSync";
import { useFeedMuted } from "@/lib/mute";
import TrackTip from "@/components/TrackTip";
import TipButton from "@/components/TipButton";
import { useTrackArtist } from "@/hooks/useSounds";
import { ROYALTY_BPS } from "@/lib/royalty";
import { useCreatePost } from "@/components/CreatePostContext";
import { decodeBody, postOptions, type VideoEnvelope } from "@/lib/envelope";
import { formatCount } from "@/lib/format";
import Avatar from "@/components/Avatar";
import MediaVideo from "@/components/MediaVideo";
import VideoScrubber, { useScrubReveal } from "@/components/VideoScrubber";
import UserLink from "@/components/UserLink";
import SaveButton from "@/components/SaveButton";
import { useNsfwHider } from "@/hooks/useNsfwHider";
import { captionLooksMature, isNsfwNostrReel, postedMature } from "@/lib/nsfw";
import { MatureCover, useMature } from "@/hooks/useMature";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import ViewCount from "@/components/ViewCount";
import { useTrackView } from "@/hooks/useViews";
import { hasViewed } from "@/lib/views";
import { useNostrReels, type ReelsMode } from "@/hooks/useNostrReels";
import { useNostrSocial } from "@/hooks/useNostrFeed";
import { useReelEngagement, hotScore, postCreatedMs, blendByNetwork } from "@/hooks/useReelHot";
import { useBskyReels, type BskyReel } from "@/hooks/useBskyReels";
import BskyReelItem from "@/components/BskyReelItem";
import { loadNostrLists } from "@/lib/nostrSocial";
import { toMs } from "@/lib/nostrFeed";
import NostrReelItem from "@/components/NostrReelItem";
import CommentsSheet from "@/components/CommentsSheet";
import { PostMenu } from "@/components/PostCard";
import { SendToButton } from "@/components/SendTo";
import { usePauseForStudio } from "@/lib/storyStudioStore";

// The comments sheet reuses the post page's comment list + composer.
const PostComments = lazy(() => import("@/pages/PostDetail").then((m) => ({ default: m.PostComments })));
import type { NostrReel } from "@/lib/nostrReels";
import type { NostrProfile } from "@/lib/nostrFeed";

const isReel = (p: SocialPost): boolean => {
  if (p.reply_to_id) return false;
  const d = decodeBody(p.body);
  return d.kind === "video" && d.data.t === "reel";
};

/** Reels kept mounted on each side of the one in view. Each mounted reel
 *  preloads its whole video, so mounting every reel at once was very heavy. */
const REEL_WINDOW = 2;

export type FeedItem =
  | { type: "rouge"; post: SocialPost; sponsored: boolean }
  | { type: "nostr"; reel: NostrReel; profile?: NostrProfile }
  | { type: "bsky"; reel: BskyReel };

const TAB_KEY = "rougee-gram:reels-tab";
const readTab = (): ReelsMode => {
  try {
    return localStorage.getItem(TAB_KEY) === "following" ? "following" : "foryou";
  } catch {
    return "foryou";
  }
};

/** The reels feed for a tab: RouGee reels (plus sponsored, For you only) mixed
 *  with Nostr reels. Shared by the Reels page and the full-screen viewer. */
export function useReelFeed(tab: ReelsMode, enabled = true, active = 0) {
  const forYou = tab === "foryou";
  const global = useGlobalTimeline();
  const followingFeed = useFollowingFeed(enabled && !forYou);
  const { address, publicKey } = useAuth();
  const { data: sponsored } = useSponsoredPosts();

  // Your Nostr follows/mutes drive both tabs (Home loads these too, but Reels
  // can be opened first).
  useEffect(() => {
    loadNostrLists(address || "anon");
  }, [address]);

  const source = forYou ? global : followingFeed;
  const reels = ((source.data ?? []) as SocialPost[]).filter(isReel);
  const nostr = useNostrReels(tab);
  const bsky = useBskyReels(enabled && forYou);

  // For you: hottest first — likes, comments, reposts and views, decayed by
  // age, with a per-session random mix (see hotScore).
  const engagement = useReelEngagement(reels, nostr.reels, enabled && forYou);
  const { follows } = useNostrSocial();
  const rankReady = !forYou || engagement.isFetched || engagement.isError || (!reels.length && !nostr.reels.length);
  // Once shown, the order is kept for this visit; reels that load later are
  // ranked among themselves and added after (nothing reshuffles mid-scroll).
  const [frozen] = useState(() => new Map<ReelsMode, string[]>());

  const feed: FeedItem[] = [];
  if (forYou) {
    const eng = engagement.data;
    const rougeScored = reels.map((post) => ({
      item: { type: "rouge", post, sponsored: false } as FeedItem,
      s: hotScore(post.id, postCreatedMs(post), eng?.get(post.id), { rouge: true, viewer: publicKey }),
    }));
    const nostrScored = nostr.reels.map((reel) => ({
      item: { type: "nostr", reel } as FeedItem,
      s: hotScore(reel.id, reel.created_at * 1000, eng?.get(reel.id), {
        pubkey: reel.pubkey,
        tags: reel.hashtags,
        follows,
        viewer: publicKey,
      }),
    }));
    // Bluesky posts come with their counts.
    const bskyScored = bsky.reels.map((reel) => ({
      item: { type: "bsky", reel } as FeedItem,
      s: hotScore(
        reel.id,
        reel.created_at * 1000,
        { likes: reel.likes, replies: reel.replies, reposts: reel.reposts, views: 0 },
        { pubkey: reel.did, viewer: publicKey },
      ),
    }));
    const scored = blendByNetwork([
      { items: rougeScored, weight: 1.2 },
      { items: bskyScored, weight: 1 },
      { items: nostrScored, weight: 0.9 },
    ]).map((item) => ({ item }));

    const order = frozen.get(tab) ?? [];
    const byId = new Map(scored.map((x) => [feedItemId(x.item), x.item]));
    const ranked: FeedItem[] = [];
    for (const id of order) {
      const it = byId.get(id);
      if (it) ranked.push(it);
    }
    const inOrder = new Set(order);
    for (const x of scored) if (!inOrder.has(feedItemId(x.item))) ranked.push(x.item);
    // Lock the reel you're on and the next one (already buffering); later
    // slots stay open so hot Nostr reels that arrive a few seconds after the
    // RouGee ones still rank in. Everything locks once Nostr has loaded.
    if (rankReady && ranked.length) {
      const all = !nostr.isLoading && !source.isLoading && !bsky.isLoading;
      const n = all ? ranked.length : Math.min(active + 2, ranked.length);
      if (order.length < n) frozen.set(tab, ranked.slice(0, n).map(feedItemId));
    }

    // Sponsored reels (boosted reel posts not already organically present):
    // one after every 4th reel, as before.
    const sponsoredReels = (sponsored ?? [])
      .filter(isReel)
      .filter((p) => !reels.some((r) => r.id === p.id));
    let sp = 0;
    ranked.forEach((it, i) => {
      feed.push(it);
      if (sp < sponsoredReels.length && (i + 1) % 4 === 0) {
        feed.push({ type: "rouge", post: sponsoredReels[sp++], sponsored: true });
      }
    });
  } else {
    // Following: both follow graphs, newest first, no ads.
    const items: { at: number; item: FeedItem }[] = [
      ...reels.map((post) => ({ at: toMs(post.created_at), item: { type: "rouge", post, sponsored: false } as FeedItem })),
      ...nostr.reels.map((reel) => ({ at: reel.created_at * 1000, item: { type: "nostr", reel } as FeedItem })),
    ];
    items.sort((x, y) => y.at - x.at);
    for (const x of items) feed.push(x.item);
  }

  // For you waits (≤ ~2s) for the counts, so the first reel is a hot one.
  const freshLoading =
    source.isLoading ||
    (feed.length === 0 && (nostr.isLoading || bsky.isLoading)) ||
    (feed.length > 0 && !rankReady);

  // Instant open: reels saved from the last visit (ones you hadn't watched
  // yet) play right away while the fresh feed loads, then the fresh feed
  // follows them — nothing is swapped out from under you.
  const [heads] = useState(() => new Map<ReelsMode, FeedItem[]>());
  if (!heads.has(tab)) heads.set(tab, loadReelSnap(tab));
  const head = heads.get(tab)!;
  const all = head.length
    ? [...head, ...feed.filter((x) => !head.some((h) => feedItemId(h) === feedItemId(x)))]
    : feed;
  // iPhone app: NSFW reels are left out (unless turned on at rougee.app).
  const nsfw = useNsfwHider();
  const shownFeed = nsfw.active
    ? all.filter((x) =>
        x.type === "rouge"
          ? !nsfw.hidesNsfw(x.post)
          : x.type === "bsky"
            ? !x.reel.adult && !nsfw.marked(x.reel.uri)
            : !isNsfwNostrReel(x.reel, nsfw.marked),
      )
    : all;

  useEffect(() => {
    if (freshLoading || !feed.length) return;
    const shown = new Set(head.map(feedItemId));
    saveReelSnap(
      tab,
      feed.filter((x) => !(x.type === "rouge" && x.sponsored) && !shown.has(feedItemId(x))),
      nostr.profiles,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [freshLoading, feed.length, tab]);

  return {
    feed: shownFeed,
    loading: shownFeed.length && head.length ? false : freshLoading,
    profiles: nostr.profiles,
  };
}

/**
 * Warm up the first reel while you're still on Home (called once the Reels
 * code has preloaded): fetch its stream manifest / start buffering its file,
 * so opening Reels starts playing almost at once. Skipped on data saver.
 */
export async function warmFirstReel(client: QueryClient): Promise<void> {
  const conn = (navigator as { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  const head = loadReelSnap(readTab())[0];
  let ref: string | undefined;
  let poster: string | undefined;
  if (head?.type === "nostr") {
    ref = head.reel.url;
    poster = head.reel.poster;
  } else if (head?.type === "bsky") {
    if (head.reel.adult) return; // blurred until tapped — don't preload
    ref = head.reel.playlist;
    poster = head.reel.thumb;
  } else {
    const post = head?.post ?? client.getQueryData<SocialPost[]>(qk.timeline)?.find(isReel);
    const d = post ? decodeBody(post.body) : null;
    if (post && d?.kind === "video" && !postedMature(post) && !captionLooksMature(post)) {
      ref = d.data.cid;
      poster = d.data.poster;
    }
  }
  if (poster) {
    const img = new Image();
    void resolveMediaUrl(poster).then((u) => u && (img.src = u)).catch(() => {});
  }
  if (!ref) return;
  const url = await resolveMediaUrl(ref).catch(() => null);
  if (!url) return;
  if (/\.m3u8($|\?)/i.test(url)) {
    await warmHls(url);
    return;
  }
  const v = document.createElement("video");
  v.muted = true;
  v.preload = "auto";
  v.src = url;
  window.setTimeout(() => {
    v.removeAttribute("src");
    v.load();
  }, 20_000);
}

export const feedItemId = (x: FeedItem) => (x.type === "rouge" ? x.post.id : x.reel.id);

const SNAP_KEY = "rougee:reels-snap:";
function loadReelSnap(tab: ReelsMode): FeedItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(SNAP_KEY + tab) || "[]") as FeedItem[];
    return Array.isArray(v) ? v.filter((x) => !hasViewed(feedItemId(x))) : [];
  } catch {
    return [];
  }
}
function saveReelSnap(tab: ReelsMode, items: FeedItem[], profiles: Map<string, NostrProfile>) {
  const next = items
    .filter((x) => !hasViewed(feedItemId(x)))
    .slice(0, 6)
    .map((x) => (x.type === "nostr" ? { ...x, profile: x.profile ?? profiles.get(x.reel.pubkey) } : x));
  try {
    localStorage.setItem(SNAP_KEY + tab, JSON.stringify(next));
  } catch {
    /* quota / private mode */
  }
}

/** Vertical snap list of reels; only reels near the visible one are mounted. */
export function ReelList({
  feed,
  profiles,
  active,
  onActive,
  first,
}: {
  feed: FeedItem[];
  profiles: Map<string, NostrProfile>;
  active: number;
  onActive: (i: number) => void;
  /** Start the first reel at this time (opened from the feed mid-play). */
  first?: { startAt?: number };
}) {
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const i = Math.round(el.scrollTop / Math.max(1, el.clientHeight));
    if (i !== active) onActive(i);
  };
  // Get the next reel buffered and showing its first frame before you swipe
  // (see reelPrime). Its video attaches a moment after it mounts, so retry.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const conn = (navigator as { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;
    let tries = 0;
    const id = window.setInterval(() => {
      const slot = listRef.current?.children[active + 1] as HTMLElement | undefined;
      const v = slot?.querySelector("video");
      // A reel with a separate sound track starts that track when it plays: leave it.
      const ok = !!slot && !!v && !slot.querySelector("audio") && primeVideo(v, () => Math.abs(slot.getBoundingClientRect().top) < window.innerHeight * 0.4);
      if (ok || ++tries >= 10) window.clearInterval(id);
    }, 400);
    return () => window.clearInterval(id);
  }, [active, feed.length]);

  return (
    <div ref={listRef} onScroll={onScroll} className="hide-scrollbar h-full snap-y snap-mandatory overflow-y-auto overscroll-contain">
      {feed.map((item, i) => {
        const key = item.type !== "rouge" ? item.reel.id : item.sponsored ? `ad-${item.post.id}-${i}` : item.post.id;
        // Far-away reels are empty full-height slots so snapping still works.
        if (Math.abs(i - active) > REEL_WINDOW) {
          return <div key={key} className="h-full w-full snap-start snap-always bg-black" />;
        }
        const startAt = i === 0 ? first?.startAt : undefined;
        if (item.type === "bsky") return <BskyReelItem key={key} reel={item.reel} startAt={startAt} />;
        return item.type === "nostr" ? (
          <NostrReelItem
            key={key}
            reel={item.reel}
            profile={item.profile ?? profiles.get(item.reel.pubkey)}
            startAt={startAt}
          />
        ) : (
          <ReelItem key={key} post={item.post} sponsored={item.sponsored} startAt={startAt} />
        );
      })}
    </div>
  );
}

export default function Reels() {
  const { t } = useTranslation();
  const [tab, setTabState] = useState<ReelsMode>(readTab);
  const setTab = (next: ReelsMode) => {
    setTabState(next);
    setActive(0);
    try {
      localStorage.setItem(TAB_KEY, next);
    } catch {
      /* ignore */
    }
  };
  const forYou = tab === "foryou";
  const [active, setActive] = useState(0);
  const { open } = useCreatePost();
  const { feed, loading, profiles } = useReelFeed(tab, true, active);

  const tabs = (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-center pt-[calc(var(--reel-top,0px)+0.75rem)]">
      <div className="pointer-events-auto flex items-center gap-5 text-[15px] font-semibold" role="tablist">
        {(["following", "foryou"] as const).map((id) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => tab !== id && setTab(id)}
            className={cn(
              "relative pb-1.5 drop-shadow-[0_1px_3px_rgba(0,0,0,0.8)] transition-colors",
              tab === id ? "text-white" : "text-white/60 hover:text-white/85",
            )}
          >
            {id === "following" ? t("common.following") : t("reels.forYou", "For you")}
            {tab === id && (
              <span className="absolute inset-x-1/4 -bottom-0.5 h-[3px] rounded-full bg-white" />
            )}
          </button>
        ))}
      </div>
    </div>
  );

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-white/60" />
      </div>
    );
  } else if (feed.length === 0) {
    body = forYou ? (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
          <Film className="h-8 w-8" />
        </div>
        <div>
          <h3 className="text-lg font-semibold">No reels yet</h3>
          <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
            Post a vertical video and toggle “Reel” to start the feed.
          </p>
        </div>
        <button className="btn-primary" onClick={() => open()}>
          Create a reel
        </button>
      </div>
    ) : (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
          <Users className="h-8 w-8" />
        </div>
        <div>
          <h3 className="text-lg font-semibold">{t("reels.followingEmptyTitle", "No reels from people you follow")}</h3>
          <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
            {t(
              "reels.followingEmptyBody",
              "Follow creators on RouGee or Nostr and their reels show up here.",
            )}
          </p>
        </div>
        <button className="btn-primary" onClick={() => setTab("foryou")}>
          {t("reels.browseForYou", "Browse For you")}
        </button>
      </div>
    );
  } else {
    body = (
      <div key={tab} className="h-full">
        <ReelList feed={feed} profiles={profiles} active={active} onActive={setActive} />
      </div>
    );
  }

  return (
    // Mobile: full-bleed like TikTok — the video runs under the status bar and
    // behind the floating tab bar; overlays offset by --reel-top/--reel-bottom.
    <div className="fixed inset-0 z-0 bg-black [--reel-bottom:var(--bottom-nav-h)] [--reel-top:var(--safe-top)] md:relative md:inset-auto md:h-[calc(100dvh-2rem)] md:[--reel-bottom:0px] md:[--reel-top:0px]">
      {tabs}
      {body}
    </div>
  );
}

export function ReelItem({
  post,
  sponsored,
  startAt,
}: {
  post: SocialPost;
  sponsored?: boolean;
  /** Begin at this time (seconds) — continuing a feed video that was tapped. */
  startAt?: number;
}) {
  const { t } = useTranslation();
  const decoded = decodeBody(post.body);
  const { publicKey } = useAuth();
  const { toast } = useToast();
  const impFired = useRef(false);
  const reel = decoded.kind === "video" ? (decoded.data as VideoEnvelope) : null;
  const { tags } = postOptions(decoded);
  const { data: profile } = useProfile(post.author_pubkey);
  const { data: stats } = usePostStats(post.id);
  const like = useToggleLike(post.id, post.author_pubkey);
  const repost = useToggleRepost(post.id);
  const navigate = useNavigate();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  usePauseForStudio(videoRef);
  const { blurred, reveal } = useMature(post);
  useTrackView(videoRef, blurred ? undefined : post.id);
  const [muted, setMuted] = useFeedMuted();
  const [holding, setHolding] = useState(false);
  const [burst, setBurst] = useState(false);
  const scrub = useScrubReveal();
  const [scrubbing, setScrubbing] = useState(false);
  const [comments, setComments] = useState(false);
  const liked = stats?.liked ?? false;
  // Continue where the tapped feed video was (applied once, when it loads).
  const pendingStart = useRef(startAt);
  const onVideoRef = (el: HTMLVideoElement | null) => {
    videoRef.current = el;
    const at = pendingStart.current;
    if (!el || !at) return;
    pendingStart.current = undefined;
    const go = () => {
      try {
        el.currentTime = at;
      } catch {
        /* not seekable yet */
      }
    };
    if (el.readyState >= 1) go();
    else el.addEventListener("loadedmetadata", go, { once: true });
  };

  // Attached qRougee sound (mixed over the muted video). See envelope SoundRef.
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const sound = reel?.audio?.url ? reel.audio : null;
  const soundStart = sound?.start ?? 0;

  // When the track is baked into the file (muxed), the video plays its own audio
  // in perfect sync — skip the separate-<audio> mixing path entirely.
  const muxed = reel?.mx === 1;
  const soundUrl = muxed ? undefined : sound?.url;
  const trimStart = reel?.start ?? 0;
  // A share of a creator tip routes to this reel's track artist (royalty split).
  const { data: trackArtist } = useTrackArtist(sound?.id);

  // The mute toggle drives the track audio when a sound is attached.
  useEffect(() => {
    const a = audioElRef.current;
    if (a) a.muted = muted;
  }, [muted]);

  // Frame-accurate lock of the attached track to the video's real playback.
  useTrackSync({
    videoRef,
    audioRef: audioElRef,
    enabled: !!soundUrl && !blurred,
    soundStart,
    clipStart: trimStart,
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        const vid = videoRef.current;
        if (!vid) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          vid.play().catch(() => {}); // the track follows the video's play event
          // Sponsored reel scrolled into view → one-time view-to-earn.
          if (sponsored && !impFired.current && publicKey) {
            impFired.current = true;
            recordImpression(post.id, publicKey).then((r) => {
              if (r.earned > 0) toast(`+${r.earned} XRGE for viewing 🎉`, "success");
            });
          }
        } else {
          vid.pause();
        }
      },
      { threshold: [0, 0.6, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blurred]);

  // Gestures (TikTok/Reels-style): single tap = show the scrub bar (drag it to
  // seek), double tap = like, press-and-hold = pause in place, release = resume.
  // Mute lives on the speaker button.
  const gestures = useTapGestures({
    onSingleTap: () => {
      if (scrub.visible) scrub.hide();
      else scrub.reveal();
    },
    onDoubleTap: () => {
      if (!liked) {
        setBurst(true);
        window.setTimeout(() => setBurst(false), 700);
        like.mutate();
      }
    },
    onHoldStart: () => {
      videoRef.current?.pause(); // track follows via the video's pause event
      setHolding(true);
    },
    onHoldEnd: () => {
      videoRef.current?.play().catch(() => {}); // 'playing' re-aligns + resumes the track
      setHolding(false);
    },
  });

  if (!reel) return null;

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full snap-start snap-always items-center justify-center bg-black"
    >
      {sponsored && (
        <span className="pointer-events-none absolute left-3 top-[calc(var(--reel-top,0px)+0.75rem)] z-10 flex items-center gap-1 rounded-full bg-black/50 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-white backdrop-blur">
          <Rocket className="h-3 w-3" /> {t("ads.sponsored")}
        </span>
      )}
      {blurred ? (
        <MatureCover onReveal={reveal} className="relative z-[5] bg-transparent py-12" />
      ) : (
      <MediaVideo
        onRef={onVideoRef}
        refUri={reel.cid}
        poster={reel.poster}
        className={cn(
          "h-full w-full",
          reel.crop === "9:16" ? "object-cover" : "object-contain",
        )}
        loop
        muted={soundUrl ? true : muted}
        controls={false}
        playsInline
        clipStart={reel.start}
        clipEnd={reel.end}
      />
      )}

      {/* Attached track — mixed over the muted video, looped from its start.
          Omitted when the track is baked into the file (muxed). */}
      {sound && !muxed && !blurred && (
        <audio
          ref={audioElRef}
          src={sound.url}
          preload="auto"
          onEnded={() => {
            const a = audioElRef.current;
            if (a) {
              a.currentTime = soundStart;
              a.play().catch(() => {});
            }
          }}
        />
      )}

      {/* gesture layer — tap: scrub bar · double-tap: like · hold: pause */}
      <div
        className="absolute inset-0 touch-pan-y select-none"
        style={{ WebkitTouchCallout: "none" }}
        {...gestures}
      >
        {burst && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Heart className="h-24 w-24 animate-pop fill-white text-white drop-shadow-lg" />
          </span>
        )}
        {holding && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Pause className="h-14 w-14 fill-white/80 text-white/80 drop-shadow-lg" />
          </span>
        )}
      </div>

      {/* mute toggle */}
      <button
        onClick={() => setMuted(!muted)}
        className="absolute right-3 top-[calc(var(--reel-top,0px)+0.75rem)] z-10 rounded-full bg-black/50 p-2 text-white backdrop-blur"
        aria-label={muted ? "Unmute" : "Mute"}
      >
        {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
      </button>

      {/* action rail */}
      <div
        className={cn(
          "absolute bottom-[calc(var(--reel-bottom,0px)+6rem)] right-3 z-10 flex flex-col items-center gap-5 text-white transition-opacity",
          scrubbing && "pointer-events-none opacity-0",
        )}
      >
        <button
          onClick={() => like.mutate()}
          className="flex flex-col items-center gap-1"
          aria-label="Like"
        >
          <Heart className={cn("h-8 w-8 drop-shadow", liked && "fill-rouge-500 text-rouge-500")} />
          <span className="text-xs font-semibold">{formatCount(stats?.likes ?? 0)}</span>
        </button>
        <button
          onClick={() => setComments(true)}
          className="flex flex-col items-center gap-1"
          aria-label="Comments"
        >
          <MessageCircle className="h-8 w-8 drop-shadow" />
          <span className="text-xs font-semibold">{formatCount(stats?.replies ?? 0)}</span>
        </button>
        <button
          onClick={() => repost.mutate()}
          className="flex flex-col items-center gap-1"
          aria-label="Repost"
        >
          <Repeat2
            className={cn("h-8 w-8 drop-shadow", stats?.reposted && "text-emerald-400")}
          />
          <span className="text-xs font-semibold">{formatCount(stats?.reposts ?? 0)}</span>
        </button>
        <SendToButton route={`/p/${post.id}`} />
        <TipButton
          toAddress={profile?.address}
          toName={profile?.name}
          postId={post.id}
          iconClassName="h-8 w-8 drop-shadow"
          royaltyAddress={trackArtist?.address}
          royaltyName={sound?.artist}
          royaltyBps={ROYALTY_BPS}
        />
        <SaveButton postId={post.id} iconClassName="h-8 w-8 drop-shadow" />
        <PostMenu post={post} reel />
      </div>

      {/* author + caption */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-4 pb-[calc(var(--reel-bottom,0px)+2rem)] pr-16 text-white transition-opacity",
          scrubbing && "pointer-events-none opacity-0",
        )}
      >
        <div className="flex items-center gap-2">
          <Avatar refUri={profile?.avatarRef} seed={post.author_pubkey} name={profile?.name} size={34} />
          <UserLink pubkey={post.author_pubkey} className="text-sm font-semibold" />
          <ViewCount postId={post.id} className="ml-1 text-white/80" />
        </div>
        {reel.cap && (
          <p className="mt-2 line-clamp-2 text-sm text-white/90">{reel.cap}</p>
        )}
        {tags.length > 0 && (
          <p className="mt-1 flex items-center gap-1 truncate text-xs text-white/90">
            <UserRound className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              with{" "}
              {tags.map((h, i) => (
                <span key={h}>
                  {i > 0 ? ", " : ""}
                  <Link to={`/@${h}`} className="font-semibold hover:underline">
                    @{h}
                  </Link>
                </span>
              ))}
            </span>
          </p>
        )}
        {sound && (
          <div className="mt-2 flex max-w-full items-center gap-2">
            <button
              onClick={() => sound.id && navigate(`/sound/${encodeURIComponent(sound.id)}`)}
              aria-label={t("sound.openSound")}
              className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-black/40 px-2.5 py-1 text-xs text-white backdrop-blur transition-colors hover:bg-black/60"
            >
              <Music2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {sound.title || "Original sound"}
                {sound.artist ? ` · ${sound.artist}` : ""}
              </span>
            </button>
            {sound.id && (
              <a
                href={`https://music.rougee.app/track/${encodeURIComponent(sound.id)}`}
                target="_blank"
                rel="noreferrer"
                aria-label={t("reelPreview.openOnQrougee")}
                className="shrink-0 rounded-full bg-black/40 p-1.5 text-white backdrop-blur transition-colors hover:bg-black/60"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <TrackTip trackId={sound.id} artistName={sound.artist || sound.title} />
          </div>
        )}
      </div>

      <VideoScrubber
        videoRef={videoRef}
        visible={scrub.visible}
        onHold={(d) => {
          setScrubbing(d);
          scrub.hold(d);
        }}
        clipStart={reel.start}
        clipEnd={reel.end}
        className="bottom-[var(--reel-bottom,0px)]"
      />

      {comments && (
        <CommentsSheet onClose={() => setComments(false)}>
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
              </div>
            }
          >
            <PostComments postId={post.id} />
          </Suspense>
        </CommentsSheet>
      )}
    </div>
  );
}
