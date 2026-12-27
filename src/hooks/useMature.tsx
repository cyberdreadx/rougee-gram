import { useSyncExternalStore } from "react";
import { EyeOff } from "lucide-react";
import { useAdultMode } from "@/lib/contentPrefs";
import { decodeBody, type PostOptions } from "@/lib/envelope";
import { looksAdultText } from "@/lib/nostrReels";
import { cn } from "@/lib/utils";
import { useNsfwMark } from "@/lib/nsfwMarks";
import { useProfile } from "./useProfile";

/** Marked mature when it was posted (in the post itself, so permanent). */
export function postedMature(post: { body: string } | undefined | null): boolean {
  if (!post) return false;
  const d = decodeBody(post.body);
  return "data" in d && (d.data as PostOptions).m18 === true;
}

/** A photo or video whose caption reads as adult. (Words alone never hide text posts.) */
export function captionLooksMature(post: { body: string }): boolean {
  const d = decodeBody(post.body);
  if (d.kind !== "photo" && d.kind !== "video" && d.kind !== "carousel" && d.kind !== "story") return false;
  return looksAdultText(d.data.cap ?? "");
}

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
 */
export function useMature(post: { id: string; author_pubkey: string; body: string } | undefined | null) {
  const mode = useAdultMode();
  const { data: author } = useProfile(post?.author_pubkey);
  const id = post?.id ?? "";
  const { marked } = useNsfwMark(id);
  const open = useSyncExternalStore(subscribe, () => revealed.has(id));
  const mature =
    !!post && (postedMature(post) || marked || !!author?.matureIds?.includes(id) || captionLooksMature(post));
  return {
    mature,
    blurred: mature && mode === "blur" && !open,
    reveal: () => {
      revealed.add(id);
      listeners.forEach((l) => l());
    },
    /** Undo a tap to view. */
    cover: () => {
      if (revealed.delete(id)) listeners.forEach((l) => l());
    },
  };
}

/** What stands in for a blurred post; tap to view it. */
export function MatureCover({ onReveal, className }: { onReveal: () => void; className?: string }) {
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
