import { MatureCover, useMature } from "@/hooks/useMature";
import { useCallback, useEffect, useRef, useState } from "react";
import { feedImageWidth } from "@/lib/media";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { X, Volume2, VolumeX, Send, Eye, Loader2, ArrowUpRight, PlusCircle, Music2 } from "lucide-react";
import { decodeBody, encodeStory, isVideoMime, STORY_MUSIC_SECONDS, type StoryEnvelope } from "@/lib/envelope";
import { openStoryStudio } from "@/lib/storyStudioStore";
import { markStoriesSeen, type StoryGroup } from "@/hooks/useStories";
import { useProfile } from "@/hooks/useProfile";
import { useAuth } from "@/store/auth";
import { useDmCapable, useSendStoryReply } from "@/hooks/useMessenger";
import { useDmsEnabled } from "@/hooks/useDmsEnabled";
import { useToast } from "./Toast";
import { displayName } from "@/lib/profile";
import { timeAgo, formatCount } from "@/lib/format";
import { shortAddress } from "@/lib/format";
import {
  recordStoryView,
  reactToStory,
  getStoryEngagement,
  storyEngageEnabled,
} from "@/lib/storyEngage";
import { VerifiedName } from "./UserLink";
import Avatar from "./Avatar";
import MediaImage from "./MediaImage";
import { bskyPostRoute } from "@/lib/bsky";
import MediaVideo from "./MediaVideo";
import StoryMusic from "./StoryMusic";
import { useFeedMuted } from "@/lib/mute";
import RichText from "./RichText";
import TagStickers from "./TagStickers";
import { cleanStickers } from "@/lib/stickers";
import StoryOverlay, { StoryFrame, cleanStoryTexts } from "./StoryOverlay";
import { storyLookById } from "@/lib/storyLooks";
import { useMyUsername, useUsername } from "@/hooks/useUsername";

const IMAGE_MS = 5000;
const REACTIONS = ["❤️", "🔥", "😂", "😮", "😢", "👏"];

export default function StoryViewer({
  groups,
  startGroupIndex,
  onClose,
}: {
  groups: StoryGroup[];
  startGroupIndex: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [gi, setGi] = useState(startGroupIndex);
  const [si, setSi] = useState(0);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  // The app-wide sound setting: unmuted once, stories play with sound too.
  const [muted, setMuted] = useFeedMuted();
  const [reactions, setReactions] = useState<Record<string, string>>({});
  const [reply, setReply] = useState("");
  const [seenOpen, setSeenOpen] = useState(false);

  const { publicKey } = useAuth();
  const dmCapable = useDmCapable();
  const dmsEnabled = useDmsEnabled();
  const sendReply = useSendStoryReply();
  const { toast } = useToast();
  const navigate = useNavigate();

  const group = groups[gi];
  const story = group?.stories[si];
  const decoded = story ? decodeBody(story.body) : null;
  const data = decoded?.kind === "story" ? (decoded.data as StoryEnvelope) : null;
  const isVideo = isVideoMime(data?.mime);
  const { mature, blurred, reveal } = useMature(story);
  // Music played alongside (`mx` = it's already in the video file).
  const track = data?.audio?.url && !data.mx ? data.audio : null;
  const stillMs = track ? STORY_MUSIC_SECONDS * 1000 : IMAGE_MS;
  const storyTags = (data?.tags ?? [])
    .map((h) => String(h).replace(/^@/, "").toLowerCase())
    .filter((h) => /^[a-z0-9_]{3,20}$/.test(h))
    .slice(0, 10);
  const placedTags =
    storyTags.length > 0 && !isVideo && Boolean(data?.cid) && (data?.tagPos?.length ?? 0) >= 2;
  const openTag = (h: string) => {
    navigate(`/@${h}`);
    onClose();
  };
  // "Add this to your story" — offered to people tagged in someone else's story.
  const { data: myHandle } = useMyUsername();
  const { data: authorHandle } = useUsername(group?.pubkey);
  const iAmTagged =
    !!myHandle && storyTags.includes(String(myHandle).toLowerCase()) && group?.pubkey !== publicKey;
  // Opens the story editor on their media, crediting them with an @ tag.
  const doReshare = () => {
    if (!story || !data?.cid) return;
    setPaused(true);
    const s = data;
    const ok = openStoryStudio(
      encodeStory({
        cid: s.cid,
        mime: s.mime,
        w: s.w,
        h: s.h,
        dur: s.dur,
        poster: s.poster,
        audio: s.audio,
        mx: s.mx,
        start: s.start,
        end: s.end,
        m18: mature || undefined,
        tags: authorHandle ? [`@${authorHandle}`] : undefined,
        tagPos: authorHandle && !isVideoMime(s.mime) ? [50, 82] : undefined,
      }),
      authorHandle ? `Sharing @${authorHandle}'s story` : undefined,
    );
    if (!ok) toast("This story can't be shared.", "error");
  };
  const isMine = !!group && group.pubkey === publicKey;
  const myReaction = story ? reactions[story.id] : undefined;

  const { data: profile } = useProfile(group?.pubkey);

  // Record a view (others' stories only) whenever the visible segment changes.
  useEffect(() => {
    if (story && !isMine && publicKey && storyEngageEnabled()) {
      recordStoryView(story.id, publicKey);
    }
  }, [story, isMine, publicKey]);

  // Emoji that float up when you react.
  const [bursts, setBursts] = useState<{ id: number; emoji: string; x: number; bits: number[] }[]>([]);
  const burstId = useRef(0);

  function react(emoji: string, at?: HTMLElement) {
    if (!story || !publicKey) return;
    const nextVal = myReaction === emoji ? "" : emoji;
    if (nextVal) {
      const r = at?.getBoundingClientRect();
      const id = ++burstId.current;
      const x = r ? r.left + r.width / 2 : window.innerWidth / 2;
      setBursts((b) => [...b, { id, emoji, x, bits: Array.from({ length: 9 }, () => Math.random()) }]);
      window.setTimeout(() => setBursts((b) => b.filter((k) => k.id !== id)), 1500);
      try {
        navigator.vibrate?.(12);
      } catch {
        /* not supported */
      }
    }
    setReactions((m) => ({ ...m, [story.id]: nextVal }));
    void reactToStory(story.id, publicKey, nextVal);
  }

  function submitReply() {
    const text = reply.trim();
    if (!text || !group) return;
    sendReply.mutate(
      { authorPubkey: group.pubkey, text },
      {
        onSuccess: () => {
          setReply("");
          toast(t("stories.replySent"), "success");
        },
        onError: (e) => toast(e instanceof Error ? e.message : t("stories.replyFailed"), "error"),
      },
    );
  }
  const videoRef = useRef<HTMLVideoElement | null>(null);
  /** Trimmed story that already reached its end (so it only advances once). */
  const trimDone = useRef<string | null>(null);
  const downAt = useRef(0);
  const downPos = useRef({ x: 0, y: 0 });
  const moved = useRef(false);

  const next = useCallback(() => {
    setProgress(0);
    setSi((curSi) => {
      const g = groups[gi];
      if (g && curSi < g.stories.length - 1) return curSi + 1;
      // advance group
      if (gi < groups.length - 1) {
        setGi(gi + 1);
        return 0;
      }
      onClose();
      return curSi;
    });
  }, [gi, groups, onClose]);

  const prev = useCallback(() => {
    setProgress(0);
    if (si > 0) {
      setSi(si - 1);
    } else if (gi > 0) {
      const pg = groups[gi - 1];
      setGi(gi - 1);
      setSi(Math.max(0, pg.stories.length - 1));
    }
  }, [gi, si, groups]);

  // Reset progress + mark seen on each segment.
  useEffect(() => {
    setProgress(0);
    trimDone.current = null;
    if (story) markStoriesSeen([story.id]);
  }, [gi, si, story]);

  // Escape to close.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft") prev();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose, next, prev]);

  // Image auto-advance timer (video uses its own timeupdate/ended).
  useEffect(() => {
    if (isVideo || paused || blurred || !story) return;
    let raf = 0;
    const start = performance.now() - progress * stillMs;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / stillMs);
      setProgress(p);
      if (p >= 1) {
        next();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVideo, paused, blurred, story, gi, si]);

  // Pause/resume video.
  useEffect(() => {
    if (!isVideo) return;
    const v = videoRef.current;
    if (!v) return;
    if (paused) v.pause();
    else v.play().catch(() => {});
  }, [paused, blurred, isVideo, story]);

  // Press-and-hold pauses the story (image timer or video); releasing resumes.
  // A quick tap navigates (left third = previous, else next); a drag does
  // neither. Movement is tracked so a swipe doesn't register as a tap.
  function onPointerDown(e: React.PointerEvent) {
    downAt.current = performance.now();
    downPos.current = { x: e.clientX, y: e.clientY };
    moved.current = false;
    pressed.current = true;
    setPaused(true);
  }
  // Swipes: down closes (the story follows your finger), left / right jump
  // to the next / previous person, up opens the reply box.
  const [dragY, setDragY] = useState(0);
  const replyInput = useRef<HTMLInputElement>(null);
  const pressed = useRef(false);
  function onPointerMove(e: React.PointerEvent) {
    if (!pressed.current) return;
    const dx = e.clientX - downPos.current.x;
    const dy = e.clientY - downPos.current.y;
    if (!moved.current && Math.hypot(dx, dy) > 12) moved.current = true;
    if (moved.current) setDragY(dy > 0 && dy > Math.abs(dx) ? dy : 0);
  }
  function nextPerson() {
    setProgress(0);
    if (gi < groups.length - 1) {
      setGi(gi + 1);
      setSi(0);
    } else onClose();
  }
  function prevPerson() {
    if (gi === 0) return;
    setProgress(0);
    setGi(gi - 1);
    setSi(0);
  }
  function onPointerUp(e: React.PointerEvent) {
    const held = performance.now() - downAt.current;
    const wasPressed = pressed.current;
    pressed.current = false;
    setPaused(false);
    setDragY(0);
    if (wasPressed && moved.current) {
      const dx = e.clientX - downPos.current.x;
      const dy = e.clientY - downPos.current.y;
      const fast = held < 600;
      if (Math.abs(dy) > Math.abs(dx) * 1.2) {
        if (dy > 110 || (dy > 60 && fast)) onClose();
        else if (dy < -70 && fast) replyInput.current?.focus();
      } else if (Math.abs(dx) > Math.abs(dy) * 1.2 && (Math.abs(dx) > 90 || (Math.abs(dx) > 50 && fast))) {
        if (dx < 0) nextPerson();
        else prevPerson();
      }
      return;
    }
    if (held < 250 && !moved.current) {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      if (x < rect.width * 0.33) prev();
      else next();
    }
  }

  if (!group || !story || !data) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black"
      data-testid="story-viewer"
      style={dragY ? { backgroundColor: `rgba(0,0,0,${Math.max(0.3, 1 - dragY / 500)})` } : undefined}
    >
      <div
        className="relative h-full w-full max-w-[440px] bg-black"
        style={{
          transform: dragY ? `translate3d(0,${dragY}px,0) scale(${Math.max(0.82, 1 - dragY / 1600)})` : undefined,
          borderRadius: dragY ? 24 : undefined,
          overflow: dragY ? "hidden" : undefined,
          transition: dragY ? "none" : "transform 200ms ease",
        }}
      >
        {/* progress bars */}
        <div className="absolute inset-x-0 top-0 z-20 flex gap-1 p-2 pt-[calc(var(--safe-top)+0.5rem)]">
          {group.stories.map((s, idx) => (
            <div key={s.id} className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/30">
              <div
                className="h-full bg-white"
                style={{
                  width: `${idx < si ? 100 : idx === si ? progress * 100 : 0}%`,
                  transition: idx === si && !isVideo ? "none" : undefined,
                }}
              />
            </div>
          ))}
        </div>

        {/* header */}
        <div className="absolute inset-x-0 top-0 z-20 flex items-center gap-2 px-3 pb-2 pt-[calc(var(--safe-top)+1.25rem)] text-white">
          <Avatar refUri={profile?.avatarRef} seed={group.pubkey} name={profile?.name} size={32} />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-sm font-semibold">
              {profile ? displayName(profile) : ""}
            </div>
            <div className="text-xs text-white/70">{timeAgo(story.created_at)}</div>
            {data.audio && (
              <button
                onClick={() => {
                  if (!data.audio?.id) return;
                  navigate(`/sound/${encodeURIComponent(data.audio.id)}`);
                  onClose();
                }}
                className="mt-0.5 flex max-w-full items-center gap-1 text-xs text-white/90"
                aria-label={t("sound.openSound")}
                data-testid="story-music"
              >
                <Music2 className="h-3 w-3 shrink-0" />
                <span className="truncate">
                  {data.audio.title || t("reelPreview.music")}
                  {data.audio.artist ? ` · ${data.audio.artist}` : ""}
                </span>
              </button>
            )}
          </div>
          {(isVideo || track) && (
            <button
              onClick={() => setMuted(!muted)}
              className="rounded-full bg-black/40 p-2"
              aria-label={muted ? t("stories.unmute") : t("stories.mute")}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          )}
          <button onClick={onClose} className="rounded-full bg-black/40 p-2" aria-label={t("common.close")}>
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* media + tap zones */}
        <div
          className="absolute inset-0 flex select-none items-center justify-center"
          style={{ touchAction: "none", WebkitTouchCallout: "none" }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            pressed.current = false;
            setPaused(false);
            setDragY(0);
          }}
          onPointerLeave={() => {
            if (pressed.current) return; // a drag that leaves the frame still counts
            setPaused(false);
          }}
        >
          {track && !blurred && (
            <StoryMusic
              key={story.id}
              sound={track}
              muted={muted}
              paused={paused}
              videoRef={isVideo ? videoRef : undefined}
              clipStart={data.start}
            />
          )}
          {blurred ? (
            // Taps beside the button still go back / next.
            <div onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
              <MatureCover onReveal={reveal} className="rounded-2xl bg-white/10 px-10 py-8" />
            </div>
          ) : (
          <EditedFrame data={data} onTag={openTag}>
          {data.cid ? (
            isVideo ? (
              <MediaVideo
                key={story.id}
                onRef={(el) => (videoRef.current = el)}
                refUri={data.cid}
                poster={data.poster}
                className="max-h-full w-full object-contain"
                autoPlay
                muted={muted || !!track}
                clipStart={data.start}
                controls={false}
                playsInline
                onEnded={next}
                onTimeUpdate={(ct, dur) => {
                  // A trimmed reel ends where its trim does.
                  const from = data.start ?? 0;
                  const to = data.end ?? dur;
                  if (!to || trimDone.current === story.id) return;
                  setProgress(Math.min(1, Math.max(0, ct - from) / Math.max(0.1, to - from)));
                  if (data.end != null && ct >= data.end) {
                    trimDone.current = story.id;
                    next();
                  }
                }}
              />
            ) : (
              placedTags ? (
                // Box sized to the image so sticker % positions match the composer.
                <div className="relative">
                  <MediaImage
                    key={story.id}
                    refUri={data.cid}
                    width={feedImageWidth()}
                    alt={data.cap || t("stories.story")}
                    className="block max-h-[100dvh] max-w-full"
                  />
                  <TagStickers tags={storyTags} pos={data.tagPos ?? []} onTap={openTag} />
                </div>
              ) : (
                <MediaImage
                  key={story.id}
                  refUri={data.cid}
                  width={feedImageWidth()}
                  alt={data.cap || t("stories.story")}
                  className="max-h-full w-full object-contain"
                />
              )
            )
          ) : (
            // Text-card story (a re-shared text / quote post with no media).
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-rouge-700 via-rouge-900 to-black px-8">
              <p className="max-h-full overflow-y-auto whitespace-pre-wrap break-words text-center text-xl font-medium leading-relaxed text-white">
                {data.txt}
              </p>
            </div>
          )}
          </EditedFrame>
          )}
        </div>

        {/* caption + engagement (higher z than the tap layer; own handlers) */}
        <div
          className="kb-lift absolute inset-x-0 z-30 flex flex-col gap-2 bg-gradient-to-t from-black/80 to-transparent px-3 pb-4 pt-8"
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
        >
          {/* Tagged people — tappable @handle stickers (Instagram-style). */}
          {storyTags.length > 0 && !placedTags && !data.txts?.length && (
            <div className="flex flex-wrap justify-center gap-1.5">
              {storyTags.map((h) => (
                <button
                  key={h}
                  onClick={() => openTag(h)}
                  className="flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-sm font-bold text-rouge-600 shadow-lg"
                >
                  @{h}
                </button>
              ))}
            </div>
          )}

          {data.cap && (
            <p
              className="whitespace-pre-wrap break-words px-1 text-center text-sm text-white [&_a]:font-semibold"
              onClick={(e) => {
                // A tapped @mention / #tag link navigates — close the viewer too.
                if ((e.target as HTMLElement).closest("a")) onClose();
              }}
            >
              <RichText text={data.cap} />
            </p>
          )}

          {iAmTagged && data.cid && (
            <button
              onClick={doReshare}
              className="mx-auto flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black shadow-lg disabled:opacity-60"
            >
              <PlusCircle className="h-4 w-4" />
              Add this to your story
            </button>
          )}

          {/* Attribution for a re-shared post ("Add to your story") — tap through
              to the original. */}
          {data.ref && (
            <button
              onClick={() => {
                navigate(
                  data.src === "n"
                    ? `/n/${data.ref}`
                    : data.src === "b"
                      ? bskyPostRoute(data.ref!)
                      : `/p/${data.ref}`,
                );
                onClose();
              }}
              className="mx-auto flex max-w-[80%] items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-medium text-white backdrop-blur hover:bg-white/25"
            >
              <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {t("stories.viewPost")}
                {data.by ? ` · ${data.by}` : ""}
                {data.src === "n" ? " · Nostr" : data.src === "b" ? " · Bluesky" : ""}
              </span>
            </button>
          )}

          {isMine ? (
            storyEngageEnabled() && (
              <button
                onClick={() => setSeenOpen(true)}
                className="mx-auto flex items-center gap-1.5 rounded-full bg-black/40 px-3 py-1.5 text-xs text-white"
              >
                <Eye className="h-4 w-4" /> {t("stories.seenByTap")}
              </button>
            )
          ) : (
            <>
              {storyEngageEnabled() && (
                <div className="flex items-center justify-center gap-2">
                  {REACTIONS.map((e) => (
                    <button
                      key={e}
                      onClick={(ev) => react(e, ev.currentTarget)}
                      className={
                        "text-2xl transition-transform duration-200 active:scale-75 " +
                        (myReaction === e ? "story-react-picked scale-125" : "opacity-80 hover:opacity-100")
                      }
                      aria-label={t("stories.react", { emoji: e })}
                    >
                      {e}
                    </button>
                  ))}
                </div>
              )}
              {dmsEnabled && dmCapable && (
                <div className="flex items-center gap-2">
                  <input
                    ref={replyInput}
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    onFocus={() => setPaused(true)}
                    onBlur={() => setPaused(false)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") submitReply();
                    }}
                    placeholder={t("stories.replyTo", { name: profile ? displayName(profile) : t("stories.story") })}
                    className="flex-1 rounded-full border border-white/30 bg-black/40 px-4 py-2 text-sm text-white placeholder:text-white/50 focus:outline-none"
                  />
                  <button
                    onClick={submitReply}
                    disabled={!reply.trim() || sendReply.isPending}
                    className="rounded-full bg-rouge-600 p-2 text-white disabled:opacity-40"
                    aria-label={t("stories.sendReply")}
                  >
                    {sendReply.isPending ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : (
                      <Send className="h-5 w-5" />
                    )}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {bursts.length > 0 && (
        <div className="pointer-events-none fixed inset-0 z-[75] overflow-hidden" data-testid="story-react-burst">
          {bursts.map((b) =>
            b.bits.map((n, i) => (
              <span
                key={`${b.id}-${i}`}
                className="story-react-float absolute bottom-24 select-none"
                style={
                  {
                    left: b.x,
                    fontSize: `${22 + n * 26}px`,
                    animationDelay: `${i * 45}ms`,
                    animationDuration: `${900 + n * 500}ms`,
                    "--dx": `${(((i * 37) % 100) / 100 - 0.5) * 220}px`,
                    "--rise": `${-(38 + n * 34)}vh`,
                    "--rot": `${(n - 0.5) * 50}deg`,
                  } as React.CSSProperties
                }
              >
                {b.emoji}
              </span>
            )),
          )}
        </div>
      )}

      {seenOpen && story && (
        <SeenBySheet storyId={story.id} onClose={() => setSeenOpen(false)} />
      )}
    </div>
  );
}

/** Author-only viewer/reaction list for one of your own stories. */
function SeenBySheet({ storyId, onClose }: { storyId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ["storyEngage", storyId],
    queryFn: () => getStoryEngagement(storyId),
    staleTime: 15_000,
  });
  // reactions keyed by viewer, so we can show an emoji next to each name.
  const reactionByViewer = new Map((data?.reactions ?? []).map((r) => [r.from, r.emoji]));

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60" onClick={onClose}>
      <div
        className="glass w-full max-w-[440px] rounded-t-2xl p-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
          <Eye className="h-4 w-4" /> {t("stories.seenBy", { count: formatCount(data?.viewCount ?? 0) })}
        </div>
        {!data || data.views.length === 0 ? (
          <p className="py-8 text-center text-sm text-ink-muted">{t("stories.noViews")}</p>
        ) : (
          <ul className="max-h-[55vh] space-y-1 overflow-y-auto">
            {data.views.map((v) => (
              <SeenByRow key={v.viewer} viewer={v.viewer} at={v.at} emoji={reactionByViewer.get(v.viewer)} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function SeenByRow({ viewer, at, emoji }: { viewer: string; at: number; emoji?: string }) {
  const { data: profile } = useProfile(viewer);
  return (
    <li className="flex items-center gap-3 rounded-xl px-2 py-2">
      <Avatar refUri={profile?.avatarRef} seed={viewer} name={profile?.name} size={36} />
      <div className="min-w-0 flex-1 leading-tight">
        <VerifiedName pubkey={viewer} className="truncate text-sm font-semibold" />
        <div className="truncate text-xs text-ink-muted">
          <span className="font-mono">{shortAddress(profile?.address ?? "", 8, 4)}</span> · {timeAgo(at)}
        </div>
      </div>
      {emoji && <span className="shrink-0 text-lg">{emoji}</span>}
    </li>
  );
}

/**
 * A story made in the story editor: media in the 9:16 frame it was composed in,
 * with its filter, animated effect and texts drawn live. Plain stories render
 * as before. Texts with an @mention open that profile.
 */
function EditedFrame({ data, onTag, children }: { data: StoryEnvelope; onTag: (h: string) => void; children: React.ReactNode }) {
  const edited = !!((Array.isArray(data.txts) && data.txts.length) || (Array.isArray(data.stk) && data.stk.length) || data.flt || data.fx);
  if (!edited) return <>{children}</>;
  return (
    <StoryFrame className="relative overflow-hidden">
      <div className="absolute inset-0 flex items-center justify-center" style={{ filter: storyLookById(data.flt)?.filter }}>
        {children}
      </div>
      <StoryOverlay
        flt={data.flt}
        fx={data.fx}
        stk={cleanStickers(data.stk)}
        txts={cleanStoryTexts(data.txts)}
        onTextTap={(tx) => {
          const m = /@([a-z0-9_]{3,20})/i.exec(tx.t);
          if (m) onTag(m[1].toLowerCase());
        }}
      />
    </StoryFrame>
  );
}
