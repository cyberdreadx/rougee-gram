import { useParams, useNavigate } from "react-router-dom";
import { safeDecode } from "@/lib/uri";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Hash } from "lucide-react";
import { useHashtagFeed } from "@/hooks/useNostrFeed";
import FeedList from "@/components/FeedList";
import { useMemo } from "react";
import { useBskyTag } from "@/hooks/useBskyFeed";
import { toMs } from "@/lib/nostrFeed";

/**
 * Posts for a hashtag across the networks — live Nostr notes (queried from
 * relays by the tag) and Bluesky posts merged with recent RougeChain posts
 * carrying it. No
 * server-side tag index exists, so the rouge side is limited to the recent
 * timeline; the Nostr side queries relays directly.
 */
export default function TagPage() {
  const { t } = useTranslation();
  const { tag = "" } = useParams<{ tag: string }>();
  const navigate = useNavigate();
  const slug = safeDecode(tag).toLowerCase();
  const nostr = useHashtagFeed(slug);
  const bskyTag = useBskyTag(slug, !!slug);
  const posts = useMemo(
    () => [...nostr.posts, ...bskyTag.posts].sort((a, b) => toMs(b.created_at) - toMs(a.created_at)),
    [nostr.posts, bskyTag.posts],
  );
  // Show posts as soon as either network has some.
  const isLoading = (nostr.loading || bskyTag.isLoading) && posts.length === 0;

  return (
    <div>
      <header className="sticky top-[var(--top-bar-h)] z-20 flex items-center gap-3 border-b border-white/[0.06] bg-black/60 backdrop-saturate-[1.8] px-4 py-3 backdrop-blur md:top-0">
        <button onClick={() => navigate(-1)} aria-label={t("common.back")}>
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink-soft">
            <Hash className="h-4 w-4 text-rouge-400" />
          </span>
          <div className="min-w-0 leading-tight">
            <h1 className="truncate text-base font-semibold">#{slug}</h1>
            <p className="text-xs text-ink-muted">
              {isLoading ? "…" : t("tag.recentPosts", { count: posts.length })}
            </p>
          </div>
        </div>
      </header>

      <FeedList
        reelQueue
        posts={posts}
        isLoading={isLoading}
        emptyState={
          <div className="px-6 py-16 text-center text-sm text-ink-muted">
            {t("tag.noPosts", { tag: slug })}
          </div>
        }
      />
    </div>
  );
}
