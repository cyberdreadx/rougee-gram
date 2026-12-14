import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/store/auth";
import { loadNostrLists } from "@/lib/nostrSocial";
import { getHomeTab, setHomeTab } from "@/lib/homeTab";
import { Link } from "react-router-dom";
import { Compass, Camera, Plus } from "lucide-react";
import { setNewPosts } from "@/lib/newPosts";
import { useFollowingFeed } from "@/hooks/useSocial";
import { useDiscoverFeed, useNostrFollowingFeed } from "@/hooks/useNostrFeed";
import { useBskyDiscover, useBskyFollowing } from "@/hooks/useBskyFeed";
import { interleave } from "@/lib/bskyFeed";
import { DISCOVER_TOPICS, toMs, type FeedPost } from "@/lib/nostrFeed";
import { useCreatePost } from "@/components/CreatePostContext";
import FeedList from "@/components/FeedList";
import StoriesTray from "@/components/StoriesTray";
import { CustomFeedView, NewFeedModal, useFeedOwner } from "@/components/CustomFeeds";
import { syncFeeds, useCustomFeeds } from "@/lib/customFeeds";
import { loadFeedSnapshot, saveFeedSnapshot } from "@/lib/feedSnapshot";
import { cn } from "@/lib/utils";
import ClaimUsernameNudge from "@/components/ClaimUsername";

/** Built-in tabs, or `feed:<id>` for one of the viewer's custom feeds. */
type Tab = "following" | "discover" | `feed:${string}`;

export default function Home() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>(getHomeTab);
  const [topic, setTopic] = useState<string | null>(null);

  // Remember the chosen tab so each person lands on what they prefer.
  const selectTab = (next: Tab) => {
    setTab(next);
    if (next === "following" || next === "discover") setHomeTab(next);
  };
  const feedOwner = useFeedOwner();
  const customFeeds = useCustomFeeds(feedOwner);
  const [creatingFeed, setCreatingFeed] = useState(false);
  const customFeed = tab.startsWith("feed:")
    ? customFeeds.find((f) => `feed:${f.id}` === tab)
    : undefined;
  // A deleted (or other-account) custom feed falls back to Discover.
  useEffect(() => {
    if (tab.startsWith("feed:") && !customFeed) setTab("discover");
  }, [tab, customFeed]);
  // Only load the feed whose tab is open — loading Discover and Following
  // together doubled the work on every visit.
  const rougeFollowing = useFollowingFeed(tab === "following");
  // The Following tab spans both networks: RougeChain follows + the accounts you
  // follow on Nostr. Only subscribe to the Nostr side while that tab is open.
  const nostrFollowing = useNostrFollowingFeed(tab === "following");
  const discover = useDiscoverFeed(topic, tab === "discover");
  // Bluesky rides along: your Bluesky timeline in Following, What's Hot (or the
  // topic's top posts) mixed into Discover.
  const bskyFollowing = useBskyFollowing(tab === "following");
  const bskyDiscover = useBskyDiscover(topic, tab === "discover");
  const { open } = useCreatePost();
  const { address } = useAuth();

  // New Discover posts show as a badge on the Home tab icon (see Layout);
  // tapping Home reveals them.
  const pendingNew = tab === "discover" ? discover.newCount : 0;
  const revealNew = discover.showNew;
  useEffect(() => {
    setNewPosts(pendingNew, revealNew);
  }, [pendingNew, revealNew]);
  useEffect(() => () => setNewPosts(0, null), []);

  // Load the viewer's Nostr follows / mutes / bookmarks once, for the cards.
  useEffect(() => {
    loadNostrLists(address || "anon");
    syncFeeds(address || "anon");
  }, [address]);

  // Merge the follow graphs (RouGee, Nostr, Bluesky), newest-first, deduped by id.
  const followingData = useMemo<FeedPost[]>(() => {
    const rouge = (rougeFollowing.data ?? []) as FeedPost[];
    const seen = new Set<string>();
    const out: FeedPost[] = [];
    for (const p of [...rouge, ...nostrFollowing.posts, ...bskyFollowing.posts]) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
    out.sort((a, b) => toMs(b.created_at) - toMs(a.created_at));
    return out;
  }, [rougeFollowing.data, nostrFollowing.posts, bskyFollowing.posts]);

  // One Bluesky post after every three RouGee/Nostr ones, so its volume can't
  // drown out the rest.
  const discoverData = useMemo(
    () => interleave(discover.data ?? [], bskyDiscover.posts, 3),
    [discover.data, bskyDiscover.posts],
  );

  const active =
    tab === "following"
      ? {
          data: followingData,
          // Keep the spinner only until we have something to show; let Nostr
          // notes keep streaming in behind an already-rendered feed.
          isLoading:
            rougeFollowing.isLoading ||
            ((nostrFollowing.isLoading || bskyFollowing.isLoading) && followingData.length === 0),
          isError: rougeFollowing.isError,
        }
      : {
          ...discover,
          data: discoverData,
          isLoading: discover.isLoading && discoverData.length === 0,
          isError: discover.isError && discoverData.length === 0,
        };

  // Paint the last-seen feed instantly while the fresh one loads (Instagram-
  // style), then remember the fresh one for next time.
  const snapKey = `${feedOwner}:${tab}:${topic ?? ""}`;
  const snapshot = useMemo(() => loadFeedSnapshot(snapKey), [snapKey]);
  const fresh = active.data ?? [];
  // Save when the top posts change, or their Nostr names/avatars arrive (not
  // on every like-count tick) — so next open paints real names, not keys.
  const topSig = fresh
    .slice(0, 12)
    .map((p) => `${p.id}|${p.nostr?.name ?? ""}|${p.nostr?.avatar ? 1 : 0}`)
    .join(",");
  useEffect(() => {
    if (!active.isLoading && fresh.length > 0) saveFeedSnapshot(snapKey, fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapKey, active.isLoading, topSig]);
  const showPosts = fresh.length > 0 ? fresh : snapshot;
  const showLoading = active.isLoading && snapshot.length === 0;

  return (
    <div>
      <StoriesTray />
      <ClaimUsernameNudge className="mx-3 mt-2" />

      {/* Segmented tabs */}
      <div
        className="sticky top-[var(--top-bar-h)] z-20 px-3 py-2 md:top-0"
      >
        <div className="segmented overflow-x-auto" style={{ scrollbarWidth: "none" }} data-tip="home-tabs">
        <TabButton active={tab === "discover"} onClick={() => selectTab("discover")}>
          {t("home.discover")}
        </TabButton>
        <TabButton active={tab === "following"} onClick={() => selectTab("following")}>
          {t("common.following")}
        </TabButton>
        {customFeeds.map((f) => (
          <TabButton key={f.id} active={tab === `feed:${f.id}`} onClick={() => selectTab(`feed:${f.id}`)}>
            {f.name}
          </TabButton>
        ))}
        <button
          onClick={() => setCreatingFeed(true)}
          className="flex shrink-0 items-center rounded-full px-3 text-white/60 hover:text-white"
          aria-label="New custom feed"
          title="New custom feed"
        >
          <Plus className="h-4 w-4" />
        </button>
        </div>
      </div>
      {creatingFeed && (
        <NewFeedModal
          onClose={() => setCreatingFeed(false)}
          onCreated={(f) => selectTab(`feed:${f.id}`)}
        />
      )}

      {tab === "discover" && (
        <div
          className="flex gap-2 overflow-x-auto px-3 pb-2"
          style={{ scrollbarWidth: "none" }}
        >
          {DISCOVER_TOPICS.map((tp) => (
            <TopicChip key={tp.label} active={topic === tp.id} onClick={() => setTopic(tp.id)}>
              {tp.label}
            </TopicChip>
          ))}
          {discover.trending
            .filter((tag) => !DISCOVER_TOPICS.some((d) => d.id === tag))
            .map((tag) => (
              <TopicChip key={`tr-${tag}`} active={topic === tag} onClick={() => setTopic(tag)}>
                #{tag}
              </TopicChip>
            ))}
        </div>
      )}


      {customFeed ? (
        <CustomFeedView key={customFeed.id} feed={customFeed} />
      ) : (
      <FeedList
        // Remount per tab/topic so each starts from the first batch again.
        key={`${tab}:${topic ?? ""}`}
        posts={showPosts}
        isLoading={showLoading}
        isError={active.isError}
        showSponsored
        emptyState={
          tab === "following" ? (
            <div className="flex flex-col items-center gap-4 px-6 py-16 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
                <Compass className="h-8 w-8" />
              </div>
              <div>
                <h3 className="text-lg font-semibold">{t("home.feedQuiet")}</h3>
                <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
                  {t("home.feedQuietHint")}
                </p>
              </div>
              <div className="flex gap-2">
                <button className="btn-soft" onClick={() => selectTab("discover")}>
                  {t("home.browseDiscover")}
                </button>
                <Link to="/explore" className="btn-primary">
                  {t("nav.explore")}
                </Link>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-4 px-6 py-16 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
                <Camera className="h-8 w-8" />
              </div>
              <div>
                <h3 className="text-lg font-semibold">{t("home.noPhotos")}</h3>
                <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
                  {t("home.noPhotosHint")}
                </p>
              </div>
              <button className="btn-primary" onClick={() => open()}>
                {t("home.shareFirst")}
              </button>
            </div>
          )
        }
      />
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn("segment min-w-[6rem] shrink-0 py-2 text-sm", active && "segment-active")}
    >
      {children}
    </button>
  );
}

function TopicChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "shrink-0 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-all duration-300 ease-spring active:scale-95",
        active
          ? "bg-white text-black"
          : "bg-white/[0.08] text-white/75 hover:bg-white/[0.12] hover:text-white",
      )}
    >
      {children}
    </button>
  );
}
