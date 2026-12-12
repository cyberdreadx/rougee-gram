import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Heart, MessageCircle, Repeat2, Volume2, VolumeX, Pause, ExternalLink } from "lucide-react";
import type { NostrReel } from "@/lib/nostrReels";
import type { NostrProfile } from "@/lib/nostrFeed";
import { buildReaction, buildRepost, publishEvent, markActed } from "@/lib/nostrAuth";
import { useActed } from "@/hooks/useNostrFeed";
import { useAuth } from "@/store/auth";
import { useMyProfile } from "@/hooks/useProfile";
import { resolveMediaUrl } from "@/lib/media";
import { shortAddress } from "@/lib/format";
import { useTapGestures } from "@/hooks/useTapGestures";
import { useFeedMuted } from "@/lib/mute";
import { recordTaste, tagsFromText, TASTE_WEIGHTS } from "@/lib/taste";
import MediaVideo from "./MediaVideo";
import Avatar from "./Avatar";
import { cn } from "@/lib/utils";

/** A Nostr video shown full-screen in Reels. Likes/reposts publish to Nostr,
 *  comments open the note's page. Same gestures as a RouGee reel. */
export default function NostrReelItem({ reel, profile }: { reel: NostrReel; profile?: NostrProfile }) {
  const navigate = useNavigate();
  const { address, publicKey } = useAuth();
  const myProfile = useMyProfile();
  const acted = useActed()[reel.id];
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useFeedMuted();
  const [holding, setHolding] = useState(false);
  const [burst, setBurst] = useState(false);
  const [muteHint, setMuteHint] = useState(false);
  const [broken, setBroken] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [vertical, setVertical] = useState(reel.vertical);
  const name = profile?.name?.trim() || `${reel.pubkey.slice(0, 8)}…`;
  const owner = address || "anon";
  const note = { id: reel.eventId, pubkey: reel.pubkey, kind: reel.kind };
  const onLoadedMeta = useCallback((w: number, h: number) => setVertical(h > w * 1.2), []);

  // Play only while mostly on screen.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        const vid = videoRef.current;
        if (!vid) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) vid.play().catch(() => {});
        else vid.pause();
      },
      { threshold: [0, 0.6, 1] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const meta = async () => {
    let picture: string | undefined;
    try {
      if (myProfile?.avatarRef) picture = (await resolveMediaUrl(myProfile.avatarRef)) ?? undefined;
    } catch {
      /* optional */
    }
    return { name: myProfile?.name?.trim() || (address ? shortAddress(address) : undefined), picture };
  };

  const like = async () => {
    if (acted?.liked) return;
    markActed(reel.id, "liked");
    recordTaste(publicKey, {
      author: reel.pubkey,
      tags: [...reel.hashtags, ...tagsFromText(reel.caption)],
      weight: TASTE_WEIGHTS.like,
      dedupeKey: `nlike:${reel.id}`,
    });
    try {
      await publishEvent(owner, buildReaction(note), await meta());
    } catch (e) {
      console.warn("[nostr] reel like failed", e);
    }
  };

  const repost = async () => {
    if (acted?.reposted) return;
    markActed(reel.id, "reposted");
    try {
      await publishEvent(owner, buildRepost(note), await meta());
    } catch (e) {
      console.warn("[nostr] reel repost failed", e);
    }
  };

  const gestures = useTapGestures({
    onSingleTap: () => {
      setMuted(!muted);
      setMuteHint(true);
      window.setTimeout(() => setMuteHint(false), 650);
    },
    onDoubleTap: () => {
      if (!acted?.liked) {
        setBurst(true);
        window.setTimeout(() => setBurst(false), 700);
        void like();
      }
    },
    onHoldStart: () => {
      videoRef.current?.pause();
      setHolding(true);
    },
    onHoldEnd: () => {
      videoRef.current?.play().catch(() => {});
      setHolding(false);
    },
  });

  return (
    <div
      ref={containerRef}
      className="relative flex h-full w-full snap-start snap-always items-center justify-center bg-black"
    >
      {broken ? (
        <p className="px-8 text-center text-sm text-white/60">This video couldn't be loaded.</p>
      ) : (
        <MediaVideo
          onRef={(el) => {
            videoRef.current = el;
            if (el) el.onerror = () => setBroken(true);
          }}
          refUri={reel.url}
          poster={reel.poster}
          className={cn("h-full w-full", vertical ? "object-cover" : "object-contain")}
          loop
          muted={muted}
          controls={false}
          playsInline
          onLoadedMeta={onLoadedMeta}
        />
      )}

      <span className="pointer-events-none absolute left-3 top-3 z-10 rounded-full bg-black/50 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-purple-200 backdrop-blur">
        Nostr
      </span>

      {/* gesture layer — tap: mute · double-tap: like · hold: pause */}
      <div className="absolute inset-0 touch-pan-y select-none" style={{ WebkitTouchCallout: "none" }} {...gestures}>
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
        {muteHint && !holding && !burst && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="animate-pop rounded-full bg-black/50 p-4 backdrop-blur">
              {muted ? <VolumeX className="h-8 w-8 text-white" /> : <Volume2 className="h-8 w-8 text-white" />}
            </span>
          </span>
        )}
      </div>

      <button
        onClick={() => setMuted(!muted)}
        className="absolute right-3 top-3 z-10 rounded-full bg-black/50 p-2 text-white backdrop-blur"
        aria-label={muted ? "Unmute" : "Mute"}
      >
        {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
      </button>

      {/* action rail */}
      <div className="absolute bottom-24 right-3 flex flex-col items-center gap-5 text-white">
        <button onClick={() => void like()} className="flex flex-col items-center gap-1" aria-label="Like">
          <Heart className={cn("h-8 w-8 drop-shadow", acted?.liked && "fill-rouge-500 text-rouge-500")} />
        </button>
        <button
          onClick={() => navigate(`/n/${reel.eventId}`)}
          className="flex flex-col items-center gap-1"
          aria-label="Comments"
        >
          <MessageCircle className="h-8 w-8 drop-shadow" />
        </button>
        <button onClick={() => void repost()} className="flex flex-col items-center gap-1" aria-label="Repost">
          <Repeat2 className={cn("h-8 w-8 drop-shadow", acted?.reposted && "text-emerald-400")} />
        </button>
        <a
          href={`https://njump.me/${reel.eventId}`}
          target="_blank"
          rel="noreferrer"
          className="flex flex-col items-center gap-1"
          aria-label="Open on Nostr"
        >
          <ExternalLink className="h-7 w-7 drop-shadow" />
        </a>
      </div>

      {/* author + caption */}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-4 pb-6 pr-16 text-white">
        <button
          onClick={() => navigate(`/nostr/${reel.pubkey}`)}
          className="flex items-center gap-2 text-left"
        >
          <Avatar refUri={profile?.picture} seed={reel.pubkey} name={name} size={34} />
          <span className="text-sm font-semibold">{name}</span>
        </button>
        {reel.caption && (
          <p
            onClick={() => setExpanded((x) => !x)}
            className={cn("mt-2 whitespace-pre-line text-sm text-white/90", !expanded && "line-clamp-2")}
          >
            {reel.caption}
          </p>
        )}
      </div>
    </div>
  );
}
