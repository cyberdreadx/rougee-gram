import { useSyncExternalStore } from "react";
import { EyeOff } from "lucide-react";
import { useAdultMode } from "@/lib/contentPrefs";
import { decodeBody } from "@/lib/envelope";
import { captionLooksMature, postedMature } from "@/lib/nsfw";
import { useAuth } from "@/store/auth";
import { cn } from "@/lib/utils";
import { useNsfwMark } from "@/lib/nsfwMarks";
import { useProfile } from "./useProfile";

// Posts tapped open this session, so a reel revealed in the feed stays
// revealed in the full-screen viewer.
const revealed = new Set<string>();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/**
 * Whether a RouGee post is mature: its author said so (when posting, or later
 * in their profile), a moderator did, you marked it NSFW, or its caption reads that way.
 * `blurred` is what to act on: mature, not tapped open, and blurring is on.
 * Where NSFW is hidden (the iPhone app) lists leave these posts out; anything
 * still showing one gets a cover that doesn't open (`reveal` is undefined), and
 * so does a post whose author's profile, which may mark it, hasn't loaded.
 */
export function useMature(post: { id: string; author_pubkey: string; body: string } | undefined | null) {
  const mode = useAdultMode();
  const { publicKey } = useAuth();
  const { data: author, isPending } = useProfile(post?.author_pubkey);
  const id = post?.id ?? "";
  const { marked } = useNsfwMark(id);
  const open = useSyncExternalStore(subscribe, () => revealed.has(id));
  const mature =
    !!post && (postedMature(post) || marked || !!author?.matureIds?.includes(id) || captionLooksMature(post));
  const locked = mode === "hide" && post?.author_pubkey !== publicKey;
  const unsure = locked && !!post && isPending && !author && hasMedia(post);
  return {
    mature,
    blurred: unsure || (mature && mode !== "show" && (locked || !open)),
    reveal: locked
      ? undefined
      : () => {
          revealed.add(id);
          listeners.forEach((l) => l());
        },
    /** Undo a tap to view. */
    cover: () => {
      if (revealed.delete(id)) listeners.forEach((l) => l());
    },
  };
}

function hasMedia(post: { body: string }): boolean {
  const k = decodeBody(post.body).kind;
  return k === "photo" || k === "video" || k === "carousel" || k === "story";
}

/** Stands in for a post that's NSFW where those are hidden. Fades in late, as it's also there while a post loads. */
export function NsfwHidden({ className }: { className?: string }) {
  return (
    <div
      className={cn("flex w-full flex-col items-center justify-center gap-1.5 bg-[#141416] px-6 text-center text-white", className)}
      data-testid="nsfw-hidden"
    >
      <div className="flex animate-fade-in flex-col items-center gap-1.5 [animation-delay:900ms] [animation-fill-mode:both]">
        <EyeOff className="h-7 w-7 text-white/70" />
        <span className="text-sm font-semibold">Post hidden</span>
        <span className="text-xs text-white/60">NSFW posts are turned off for your account.</span>
      </div>
    </div>
  );
}

/** What stands in for a blurred post; tap to view it (unless it can't be opened here). */
export function MatureCover({ onReveal, className }: { onReveal?: () => void; className?: string }) {
  if (!onReveal) return <NsfwHidden className={className} />;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onReveal();
      }}
      className={cn("flex w-full flex-col items-center justify-center gap-1.5 bg-[#141416] px-6 text-center text-white", className)}
      data-testid="mature-cover"
    >
      <EyeOff className="h-7 w-7 text-white/70" />
      <span className="text-sm font-semibold">Mature content</span>
      <span className="text-xs text-white/60">Tap to view (18+)</span>
    </button>
  );
}

/** The same for a small thumbnail (the tile itself is the link). */
export function MatureTile() {
  return (
    <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-[#141416] text-white/70" data-testid="mature-tile">
      <EyeOff className="h-6 w-6" />
      <span className="text-[11px] font-semibold">18+</span>
    </span>
  );
}
