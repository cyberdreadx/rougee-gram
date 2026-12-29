import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import PostCard from "./PostCard";
import PostSkeleton from "./PostSkeleton";
import { isRenderablePost } from "@/hooks/useSocial";
import { useSponsoredPosts } from "@/hooks/usePromote";
import SponsoredPost from "./SponsoredPost";
import { decodeBody } from "@/lib/envelope";
import { isNostrPost, type FeedPost } from "@/lib/nostrFeed";
import { ReelQueueContext } from "@/lib/reelQueue";
import { prefetchPosts } from "@/lib/prefetch";
import NostrPostCard from "./NostrPostCard";
import BskyPostCard from "./BskyPostCard";
import { isBskyPost } from "@/lib/bskyFeed";
import type { More } from "@/hooks/useMore";
import { useReelSource } from "@/hooks/useReelSource";
import { useContentFilter } from "@/hooks/useModeration";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

interface Props {
  posts: FeedPost[] | undefined;
  isLoading: boolean;
  isError?: boolean;
  emptyState?: ReactNode;
  /** Only show photo posts (hides plain-text chain posts). */
  photosOnly?: boolean;
  /** Only show plain-text posts (hides media — used to surface text on Explore). */
  textOnly?: boolean;
  /** Intersperse sponsored (boosted) posts, labeled + view-to-earn. */
  showSponsored?: boolean;
  /** Opening a video carries on with this list's other videos, not For you. */
  reelQueue?: boolean;
  /** Fetches further results as the viewer nears the end. */
  more?: More;
}

export default function FeedList({
  posts,
  isLoading,
  isError,
  emptyState,
  photosOnly,
  textOnly,
  showSponsored,
  reelQueue,
  more,
}: Props) {
  const { t } = useTranslation();
  const filter = useContentFilter();
  if (isLoading) {
    return (
      <div>
        {[0, 1, 2].map((i) => (
          <PostSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (isError) {
    return (
      <div className="px-4 py-16 text-center text-sm text-ink-muted">
        {t("feed.connError")}
      </div>
    );
  }

  const visible = (posts ?? []).filter((p) => {
    if (filter.hides(p)) return false; // blocked accounts + moderator-removed posts
    if (isNostrPost(p) || isBskyPost(p)) return true; // Nostr / Bluesky posts bypass the envelope filters
    if (!isRenderablePost(p)) return false;
    const kind = decodeBody(p.body).kind;
    if (kind === "profile" || kind === "story" || kind === "note" || kind === "highlight")
      return false;
    if (photosOnly && kind !== "photo") return false;
    if (textOnly && kind !== "text") return false;
    return true;
  });

  if (visible.length === 0 && !more?.hasMore) {
    return <>{emptyState ?? <DefaultEmpty />}</>;
  }

  const body = <FeedBody visible={visible} showSponsored={showSponsored} more={more} />;
  return reelQueue ? <ReelQueue posts={visible} more={more}>{body}</ReelQueue> : body;
}

function ReelQueue({ posts, more, children }: { posts: FeedPost[]; more?: More; children: ReactNode }) {
  return <ReelQueueContext.Provider value={useReelSource(posts, more)}>{children}</ReelQueueContext.Provider>;
}

/** Loads until something new shows up; then waits for the viewer to get near again. */
const EMPTY_LOADS = 6;

/** At the end of a list with more to fetch: fetches it when the viewer comes near. */
function LoadMore({ more, count }: { more: More; count: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const now = useRef(more);
  now.current = more;
  const tries = useRef(0);
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    tries.current = 0;
    setStopped(false);
  }, [count]);
  useEffect(() => {
    if (stopped) return;
    const timer = window.setInterval(() => {
      const el = ref.current;
      if (!el || now.current.busy || el.getBoundingClientRect().top > window.innerHeight + 1500) return;
      if (tries.current >= EMPTY_LOADS) return setStopped(true);
      tries.current++;
      now.current.loadMore();
    }, 300);
    return () => window.clearInterval(timer);
  }, [stopped]);
  return (
    <div ref={ref} className="flex justify-center py-8" data-testid="load-more">
      {stopped ? (
        <button
          className="btn-soft px-6 py-2.5"
          onClick={() => {
            tries.current = 0;
            setStopped(false);
          }}
        >
          Look further back
        </button>
      ) : (
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
      )}
    </div>
  );
}

/** How many posts ahead of the one approaching the viewport to warm. */
const LOOKAHEAD = 3;
/** Posts mounted on first paint, and how many more to add each time the
 *  viewer nears the bottom. Feeds can hold hundreds of posts; mounting them
 *  all at once (images, video, observers) is what made scrolling sluggish. */
const BATCH = 8;

/** Renders the posts, optionally interspersing sponsored (boosted) posts. Split
 *  out so the sponsored hooks only run when a feed opts in (Home/Explore). */
function FeedBody({
  visible: all,
  showSponsored,
  more,
}: {
  visible: FeedPost[];
  showSponsored?: boolean;
  more?: More;
}) {
  const { data: sponsored } = useSponsoredPosts();
  const filter = useContentFilter();
  // Only mount the first `count` posts; a sentinel below them grows the window.
  const [count, setCount] = useState(BATCH);
  const visible = all.length > count ? all.slice(0, count) : all;
  const hasMore = all.length > count;
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  // Grow only in response to the viewer scrolling. (An IntersectionObserver
  // chained batch after batch on load: cards whose images hadn't loaded yet
  // were near-zero height, so the sentinel never left the viewport and the
  // whole feed mounted at once.)
  useEffect(() => {
    if (!hasMore) return;
    let raf = 0;
    let coolUntil = 0;
    let later = 0;
    // A fast flick can reach the very bottom while cooling down, and then no
    // more scroll events come: look again once the new batch has laid out.
    const again = (ms: number) => {
      window.clearTimeout(later);
      later = window.setTimeout(check, ms);
    };
    const check = () => {
      raf = 0;
      const el = sentinelRef.current;
      if (!el) return;
      const wait = coolUntil - performance.now();
      if (wait > 0) return again(wait + 20);
      if (el.getBoundingClientRect().top < window.innerHeight + 1000) {
        coolUntil = performance.now() + 500; // let the new batch lay out first
        setCount((c) => c + BATCH);
        again(520);
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(check);
    };
    // Capture so it also fires for scrolling inner containers.
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      cancelAnimationFrame(raf);
      window.clearTimeout(later);
    };
  }, [hasMore]);
  const sentinel = hasMore ? <div ref={sentinelRef} className="h-px" aria-hidden />
    : more?.hasMore ? <LoadMore more={more} count={all.length} />
    : null;
  const shownIds = new Set(visible.map((p) => p.id));
  // Don't double-show a boosted post that's already organically in the feed.
  const ads = showSponsored ? (sponsored ?? []).filter((p) => !shownIds.has(p.id) && !filter.hides(p)) : [];

  // Warm the first few posts' media up front (what the viewer sees + a little
  // below the fold). A stable signature avoids re-warming on unrelated renders.
  const sig = visible.map((p) => p.id).join(",");
  useEffect(() => {
    prefetchPosts(visible.slice(0, LOOKAHEAD + 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  // As a post nears the viewport, warm the next LOOKAHEAD posts' media so they're
  // ready by the time the viewer scrolls to / taps them. Read `visible` through a
  // ref so the callback stays stable — otherwise every feed re-render would tear
  // down and rebuild every row's IntersectionObserver.
  const visibleRef = useRef(all);
  visibleRef.current = all;
  const onApproach = useCallback(
    (index: number) =>
      prefetchPosts(visibleRef.current.slice(index + 1, index + 1 + LOOKAHEAD)),
    [],
  );

  const renderPost = (post: FeedPost, index: number) => {
    // The first two posts are what's on screen at open: their photos load first.
    const priority = index < 2;
    const card = isBskyPost(post) ? (
      <BskyPostCard post={post} />
    ) : isNostrPost(post) ? (
      <NostrPostCard post={post} priority={priority} />
    ) : (
      <PostCard post={post} priority={priority} />
    );
    return (
      <ApproachAnchor key={post.id} index={index} onApproach={onApproach}>
        {card}
      </ApproachAnchor>
    );
  };

  if (ads.length === 0) {
    return (
      <div>
        {visible.map(renderPost)}
        {sentinel}
      </div>
    );
  }

  // Slot a sponsored post in after the 2nd post, then every 5.
  const out: React.ReactNode[] = [];
  let ad = 0;
  visible.forEach((post, i) => {
    out.push(renderPost(post, i));
    if (ad < ads.length && (i === 1 || (i > 1 && (i - 1) % 5 === 0))) {
      const a = ads[ad++];
      out.push(<SponsoredPost key={`ad-${a.id}`} post={a} />);
    }
  });
  return (
    <div>
      {out}
      {sentinel}
    </div>
  );
}

/** Fires `onApproach(index)` once when its post is within ~800px of the viewport
 *  — the hook for prefetching the posts just below it. A plain block wrapper, so
 *  it doesn't alter card layout. */
function ApproachAnchor({
  index,
  onApproach,
  children,
}: {
  index: number;
  onApproach: (index: number) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          onApproach(index);
          io.disconnect(); // one-shot — only need to warm the next window once
        }
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [index, onApproach]);
  return <div ref={ref}>{children}</div>;
}

function DefaultEmpty() {
  const { t } = useTranslation();
  return (
    <div className="px-4 py-16 text-center text-sm text-ink-muted">
      {t("feed.empty")}
    </div>
  );
}
