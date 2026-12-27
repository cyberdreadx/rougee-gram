import { useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FileText, Loader2, Play } from "lucide-react";
import { useAuth } from "@/store/auth";
import { usePost } from "@/hooks/useSocial";
import { useNostrPost } from "@/hooks/useNostrFeed";
import { useProfile } from "@/hooks/useProfile";
import { useMature } from "@/hooks/useMature";
import { toBskyReel } from "@/hooks/useBskyReels";
import * as bsky from "@/lib/bsky";
import { decodeBody } from "@/lib/envelope";
import type { SharedPost } from "@/lib/internalLinks";
import { looksAdultText } from "@/lib/nostrReels";
import { useNsfwMark } from "@/lib/nsfwMarks";
import { displayName } from "@/lib/profile";
import { openReelViewer, type ReelOpen } from "@/lib/reelViewer";
import { bskyReplyImages } from "@/lib/replyMedia";
import { isGatedRef } from "@/lib/subs";
import { cn } from "@/lib/utils";
import MediaImage from "./MediaImage";

/** A post or reel sent in a chat, or saved: picture, author and text; tap to open. */
export default function SharedPostCard({ post, className }: { post: SharedPost; className?: string }) {
  if (post.net === "rouge") return <RougeCard id={post.id} route={post.route} className={className} />;
  if (post.net === "nostr") return <NostrCard id={post.id} route={post.route} className={className} />;
  return <BskyCard uri={post.id} route={post.route} className={className} />;
}

function RougeCard({ id, route, className }: { id: string; route: string; className?: string }) {
  const { data, isLoading } = usePost(id);
  const post = data?.post;
  const { data: author } = useProfile(post?.author_pubkey);
  const { blurred } = useMature(post);
  if (!post) return <Card className={className} route={route} loading={isLoading} />;
  const d = decodeBody(post.body);
  const thumb = d.kind === "video" ? d.data.poster : d.kind === "photo" ? d.data.cid : d.kind === "carousel" ? d.data.items[0]?.cid : undefined;
  const text = d.kind === "text" ? d.text : (d as { data?: { cap?: string } }).data?.cap;
  const locked = d.kind === "video" && isGatedRef(d.data.cid);
  return (
    <Card
      className={className}
      route={route}
      thumb={thumb && !blurred && !isGatedRef(thumb) ? thumb : undefined}
      name={author ? displayName(author) : undefined}
      text={blurred ? "Mature content (18+)" : text}
      video={d.kind === "video"}
      reel={d.kind === "video" && !locked ? { type: "rouge", post, sponsored: false } : undefined}
    />
  );
}

function NostrCard({ id, route, className }: { id: string; route: string; className?: string }) {
  const { post, loading, rougeeId } = useNostrPost(id);
  const { marked } = useNsfwMark(id);
  // A RouGee post's copy on Nostr: show the original.
  if (rougeeId) return <RougeCard id={rougeeId} route={`/p/${rougeeId}`} className={className} />;
  const n = post?.nostr;
  if (!post || !n) return <Card className={className} route={route} loading={loading} />;
  const video = n.videos[0];
  const adult = marked || !!n.sensitive || looksAdultText(`${post.body}\n${n.name}`);
  return (
    <Card
      className={className}
      route={route}
      thumb={adult ? undefined : n.images[0]}
      name={n.name}
      text={adult ? "May contain adult content" : post.body}
      video={!!video}
      reel={
        video && !adult
          ? {
              type: "nostr",
              reel: {
                id: post.id,
                eventId: id,
                kind: 1,
                pubkey: n.pubkey,
                url: video,
                caption: post.body,
                created_at: Math.floor(Date.parse(post.created_at) / 1000) || 0,
                hashtags: [],
              },
              profile: { name: n.name, picture: n.avatar },
            }
          : undefined
      }
    />
  );
}

function BskyCard({ uri, route, className }: { uri: string; route: string; className?: string }) {
  const { address } = useAuth();
  const nsfwMark = useNsfwMark(uri);
  const { data: p, isLoading } = useQuery({
    queryKey: ["bsky-shared", uri],
    staleTime: 5 * 60_000,
    queryFn: async () => (await bsky.getThread(address, uri, 0)).thread.post ?? null,
  });
  if (!p) return <Card className={className} route={route} loading={isLoading} />;
  const reel = toBskyReel(p);
  const safe = bsky.classify(p) === "ok" && !nsfwMark.marked;
  return (
    <Card
      className={className}
      route={route}
      thumb={safe ? (reel?.thumb ?? bskyReplyImages(p.embed)[0]) : undefined}
      name={p.author.displayName?.trim() || p.author.handle}
      text={safe ? p.record.text : "May contain adult content"}
      video={!!reel}
      reel={reel && safe ? { type: "bsky", reel } : undefined}
    />
  );
}

function Card({
  className,
  route,
  loading,
  thumb,
  name,
  text,
  video,
  reel,
}: {
  className?: string;
  route: string;
  loading?: boolean;
  thumb?: string;
  name?: string;
  text?: string;
  video?: boolean;
  /** Opens in the full-screen viewer instead of the post's page. */
  reel?: ReelOpen["item"];
}) {
  const navigate = useNavigate();
  const box = useRef<HTMLButtonElement>(null);
  const open = () => {
    const rect = box.current?.getBoundingClientRect();
    if (reel && rect) openReelViewer({ item: reel, rect });
    else navigate(route);
  };
  const picture = loading || thumb || video;
  return (
    <button
      ref={box}
      type="button"
      onClick={open}
      className={cn("block w-52 max-w-full overflow-hidden rounded-xl bg-black/30 text-left", className)}
      data-testid="shared-post"
    >
      {picture && (
        <span className={video || loading ? "relative block aspect-[4/5]" : "relative block aspect-square"}>
          {thumb && <MediaImage refUri={thumb} width={480} alt="" className="absolute inset-0 h-full w-full object-cover" />}
          {(loading || video) && (
            <span className="absolute inset-0 flex items-center justify-center">
              {loading ? (
                <Loader2 className="h-5 w-5 animate-spin opacity-70" />
              ) : (
                <span className="rounded-full bg-black/50 p-3">
                  <Play className="h-6 w-6 fill-white text-white" />
                </span>
              )}
            </span>
          )}
        </span>
      )}
      {!loading && (
        <span className="block px-3 py-2">
          <span className="flex items-center gap-1.5 truncate text-xs font-semibold">
            {!picture && <FileText className="h-3.5 w-3.5 shrink-0" />}
            {name || "Open post"}
          </span>
          {text?.trim() && <span className="mt-0.5 line-clamp-2 break-words text-xs opacity-80">{text.trim()}</span>}
        </span>
      )}
    </button>
  );
}
