import { useParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Loader2, Cloud } from "lucide-react";
import { useAuth } from "@/store/auth";
import { getThread } from "@/lib/bsky";
import { bskyToFeedPost } from "@/lib/bskyFeed";
import BskyPostCard from "@/components/BskyPostCard";

/** A single Bluesky post, opened in-app (e.g. from a re-shared story). */
export default function BskyPost() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { address } = useAuth();
  const { actor = "", rkey = "" } = useParams<{ actor: string; rkey: string }>();
  const uri = `at://${actor}/app.bsky.feed.post/${rkey}`;
  const { data: post, isLoading } = useQuery({
    queryKey: ["bsky-post-page", uri],
    queryFn: async () => {
      const r = await getThread(address, uri, 0);
      return r.thread.post ? bskyToFeedPost(r.thread.post) : null;
    },
    enabled: !!actor && !!rkey,
    staleTime: 60_000,
  });

  return (
    <div className="pb-[calc(var(--bottom-nav-h)+2rem)] md:pb-0">
      <header className="sticky top-[var(--top-bar-h)] z-20 flex items-center gap-3 border-b border-white/[0.06] bg-black/60 px-3 py-3 backdrop-blur backdrop-saturate-[1.8] md:top-0">
        <button className="btn-ghost h-9 w-9 p-0" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="flex items-center gap-1.5 text-base font-semibold">
          <Cloud className="h-4 w-4 text-ink-muted" /> {t("post.title")}
        </h1>
      </header>
      {isLoading && (
        <div className="flex justify-center py-16">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
        </div>
      )}
      {!isLoading && !post && <div className="py-16 text-center text-sm text-ink-muted">{t("post.loadError")}</div>}
      {post && (
        <div className="mx-auto max-w-xl">
          <BskyPostCard key={post.id} post={post} />
        </div>
      )}
    </div>
  );
}
