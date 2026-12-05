import { useState, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/store/auth";
import { loadNostrLists } from "@/lib/nostrSocial";
import { getHomeTab, setHomeTab } from "@/lib/homeTab";
import { Link } from "react-router-dom";
import { Compass, Camera, ArrowUp, Plus } from "lucide-react";
import { useFollowingFeed } from "@/hooks/useSocial";
import { useDiscoverFeed, useNostrFollowingFeed } from "@/hooks/useNostrFeed";
import { DISCOVER_TOPICS, toMs, type FeedPost } from "@/lib/nostrFeed";
import { useCreatePost } from "@/components/CreatePostContext";
import FeedList from "@/components/FeedList";
import StoriesTray from "@/components/StoriesTray";
import { CustomFeedView, NewFeedModal, useFeedOwner } from "@/components/CustomFeeds";
import { syncFeeds, useCustomFeeds } from "@/lib/customFeeds";
import { loadFeedSnapshot, saveFeedSnapshot } from "@/lib/feedSnapshot";
import { cn } from "@/lib/utils";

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
  const { open } = useCreatePost();
  const { address } = useAuth();

  // Load the viewer's Nostr follows / mutes / bookmarks once, for the cards.
  useEffect(() => {
    loadNostrLists(address || "anon");
    syncFeeds(address || "anon");
  }, [address]);

  // Merge both follow graphs, newest-first, deduped by id.
  const followingData = useMemo<FeedPost[]>(() => {
    const rouge = (rougeFollowing.data ?? []) as FeedPost[];
    const seen = new Set<string>();
    const out: FeedPost[] = [];
    for (const p of [...rouge, ...nostrFollowing.posts]) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
    out.sort((a, b) => toMs(b.created_at) - toMs(a.created_at));
    return out;
  }, [rougeFollowing.data, nostrFollowing.posts]);

  const active =
    tab === "following"
      ? {
          data: followingData,
          // Keep the spinner only until we have something to show; let Nostr
          // notes keep streaming in behind an already-rendered feed.
          isLoading:
            rougeFollowing.isLoading ||
            (nostrFollowing.isLoading && followingData.length === 0),
          isError: rougeFollowing.isError,
        }
      : discover;

  // Paint the last-seen feed instantly while the fresh one loads (Instagram-
  // style), then remember the fresh one for next time.
  const snapKey = `${feedOwner}:${tab}:${topic ?? ""}`;
  const snapshot = useMemo(() => loadFeedSnapshot(snapKey), [snapKey]);
  const fresh = active.data ?? [];
  // Save when the top posts change (not on every like-count tick).
  const topSig = fresh.slice(0, 12).map((p) => p.id).join(",");
  useEffect(() => {
    if (!active.isLoading && fresh.length > 0) saveFeedSnapshot(snapKey, fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapKey, active.isLoading, topSig]);
  const showPosts = fresh.length > 0 ? fresh : snapshot;
  const showLoading = active.isLoading && snapshot.length === 0;

  return (
    <div>
      <StoriesTray />

      {/* Segmented tabs */}
      <div
        className="sticky top-[var(--top-bar-h)] z-20 flex overflow-x-auto border-b border-ink-border bg-ink/55 backdrop-blur md:top-0"
        style={{ scrollbarWidth: "none" }}
      >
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
          className="flex shrink-0 items-center px-4 text-ink-muted hover:text-white"
          aria-label="New custom feed"
          title="New custom feed"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
      {creatingFeed && (
        <NewFeedModal
          onClose={() => setCreatingFeed(false)}
          onCreated={(f) => selectTab(`feed:${f.id}`)}
        />
      )}

      {tab === "discover" && (
        <div
          className="flex gap-2 overflow-x-auto border-b border-ink-border px-3 py-2"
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

      {tab === "discover" && discover.newCount > 0 && (
        <button
          onClick={() => {
            discover.showNew();
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
          className="fixed left-1/2 top-[calc(var(--top-bar-h)+3.25rem)] z-30 flex -translate-x-1/2 items-center gap-1 rounded-full border border-ink-border bg-ink/80 px-3 py-1 text-[11px] font-medium text-ink-muted shadow-sm backdrop-blur transition hover:border-rouge-500/50 hover:text-white md:top-14"
        >
          <ArrowUp className="h-3 w-3 text-rouge-400" />
          {discover.newCount} new
        </button>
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
      className={cn(
        "relative min-w-[6rem] flex-1 shrink-0 whitespace-nowrap px-4 py-3.5 text-sm font-semibold transition-colors",
        active ? "text-white" : "text-ink-muted hover:text-white",
      )}
    >
      {children}
      {active && (
        <span className="absolute inset-x-0 bottom-0 mx-auto h-0.5 w-16 rounded-full bg-rouge-500" />
      )}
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
        "shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        active
          ? "border-rouge-500 bg-rouge-600/15 text-rouge-300"
          : "border-ink-border text-ink-muted hover:text-white",
      )}
    >
      {children}
    </button>
  );
}
