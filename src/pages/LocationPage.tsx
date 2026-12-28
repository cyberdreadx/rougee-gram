import { useParams, useNavigate } from "react-router-dom";
import { safeDecode } from "@/lib/uri";
import { useTranslation } from "react-i18next";
import { ArrowLeft, MapPin } from "lucide-react";
import { useGlobalTimeline } from "@/hooks/useSocial";
import { postLocation, locationMatches } from "@/lib/discover";
import FeedList from "@/components/FeedList";

/**
 * Posts from a location. Like tags, there's no server-side location index, so
 * this filters the recent global timeline client-side (recent matches only).
 */
export default function LocationPage() {
  const { t } = useTranslation();
  const { loc = "" } = useParams<{ loc: string }>();
  const navigate = useNavigate();
  const place = safeDecode(loc);
  const { data, isLoading, isError } = useGlobalTimeline();

  const posts = (data ?? []).filter((p) => locationMatches(postLocation(p), place));

  return (
    <div>
      <header className="sticky top-[var(--top-bar-h)] z-20 flex items-center gap-3 border-b border-white/[0.06] bg-black/60 backdrop-saturate-[1.8] px-4 py-3 backdrop-blur md:top-0">
        <button onClick={() => navigate(-1)} aria-label={t("common.back")}>
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 items-center gap-2">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink-soft">
            <MapPin className="h-4 w-4 text-rouge-400" />
          </span>
          <div className="min-w-0 leading-tight">
            <h1 className="truncate text-base font-semibold">{place}</h1>
            <p className="text-xs text-ink-muted">
              {isLoading ? "…" : t("location.recentPosts", { count: posts.length })}
            </p>
          </div>
        </div>
      </header>

      <FeedList
        reelQueue
        posts={posts}
        isLoading={isLoading}
        isError={isError}
        emptyState={
          <div className="px-6 py-16 text-center text-sm text-ink-muted">
            {t("location.noPosts", { place })}
          </div>
        }
      />
    </div>
  );
}
