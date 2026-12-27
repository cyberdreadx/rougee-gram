import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Music2, ShieldAlert, Sparkles, Sticker, Trash2, Type, Wand2, X } from "lucide-react";
import { STORY_MUSIC_SECONDS, type SoundRef, type StoryText } from "@/lib/envelope";
import type { Sound } from "@/hooks/useSounds";
import { STORY_LOOKS, storyLookById } from "@/lib/storyLooks";
import { MAX_STICKERS, stickerGesture, stickerLabel, type StorySticker } from "@/lib/stickers";
import { cn } from "@/lib/utils";
import { feedImageWidth } from "@/lib/media";
import MediaImage from "./MediaImage";
import MediaVideo from "./MediaVideo";
import { MusicAlignBar } from "./ReelMusicPreview";
import StickerPicker, { StickerControls } from "./Sticker";
import SoundPicker from "./SoundPicker";
import StoryOverlay, { STORY_TEXT_COLORS, STORY_TEXT_STYLES, StoryFrame, storyTextClass, storyTextStyle } from "./StoryOverlay";
import { STORY_EFFECTS } from "./StoryEffect";

/** What the story is made of. */
export interface StudioSource {
  kind: "image" | "video" | "text";
  /** Local preview (blob: URL) for a picked/captured file. */
  url?: string;
  /** Remote media reference (re-shared post), resolved by MediaImage/MediaVideo. */
  refUri?: string;
  poster?: string;
  /** Text-card story (a re-shared text post). */
  txt?: string;
  /** Small label under the top bar, e.g. "Sharing @alice's post". */
  label?: string;
  /** Video: the shared part (seconds) and the length. */
  start?: number;
  end?: number;
  dur?: number;
}

export interface StoryEdits {
  txts: StoryText[];
  stk: StorySticker[];
  flt?: string;
  fx?: string;
  /** NSFW: covered until tapped. */
  m18?: boolean;
  /** Music picked here. */
  audio?: SoundRef;
  /** @handles mentioned in the texts (for the mentions/notify worker). */
  mentions: string[];
}

const MAX_TEXTS = 8;
const MAX_CHARS = 220;
/** Over the delete bin at the bottom of the frame? */
const inBin = (f: DOMRect, x: number, y: number) => y > f.bottom - f.height * 0.14 && Math.abs(x - (f.left + f.width / 2)) < f.width * 0.18;
type Tool = null | "sticker" | "filters" | "effects" | "music";

/** @handles in the texts, deduped, without the @. */
export function mentionsIn(txts: StoryText[]): string[] {
  const out = new Set<string>();
  for (const tx of txts) for (const m of tx.t.matchAll(/(?<![\w/])@([a-z0-9_]{3,20})(?![a-z0-9_])/gi)) out.add(m[1].toLowerCase());
  return [...out];
}

/**
 * Full-screen, Instagram-style story editor: text (drag, styles, colours, size),
 * swipeable filters and animated effects. Edits are returned as data and drawn
 * live by the story viewer, so they work on videos and re-shared media too.
 */
export default function StoryStudio({
  source,
  onClose,
  onShare,
  busyLabel,
  ready = true,
  music,
  musicInVideo,
  nsfw: alreadyNsfw,
}: {
  source: StudioSource;
  onClose: () => void;
  onShare: (edits: StoryEdits) => Promise<void> | void;
  /** Progress text while sharing (e.g. "Uploading…"). */
  busyLabel?: string;
  /** False while the media is still being prepared (e.g. video processing). */
  ready?: boolean;
  /** Music the shared post already has: it's kept, and no other can be added. */
  music?: SoundRef;
  /** …and it's already part of the video file. */
  musicInVideo?: boolean;
  /** The shared post is NSFW already: the story stays so. */
  nsfw?: boolean;
}) {
  const [txts, setTxts] = useState<StoryText[]>([]);
  const [stk, setStk] = useState<StorySticker[]>([]);
  /** The sticker being resized (tool = "sticker"). */
  const [stkSel, setStkSel] = useState(0);
  const [stkPicking, setStkPicking] = useState(false);
  const [flt, setFlt] = useState("none");
  const [fx, setFx] = useState("none");
  const [nsfw, setNsfw] = useState(!!alreadyNsfw);
  const [tool, setTool] = useState<Tool>(null);
  const [editing, setEditing] = useState<null | { index: number; draft: StoryText }>(null);
  const [dragging, setDragging] = useState<null | { index: number; sticker?: boolean; overTrash: boolean }>(null);
  const [sound, setSound] = useState<Sound | null>(null);
  const [soundStart, setSoundStart] = useState(0);
  const [picking, setPicking] = useState(false);
  const [audioDur, setAudioDur] = useState(0);
  const [busy, setBusy] = useState(false);
  const [lookToast, setLookToast] = useState<string | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const look = storyLookById(flt);

  // Escape closes the text editor, then the studio.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || picking || stkPicking) return;
      if (editing) setEditing(null);
      else if (!busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, busy, picking, stkPicking, onClose]);

  // Briefly show the filter name after a swipe.
  useEffect(() => {
    if (!lookToast) return;
    const id = setTimeout(() => setLookToast(null), 900);
    return () => clearTimeout(id);
  }, [lookToast]);

  const stepLook = (dir: 1 | -1) => {
    const i = STORY_LOOKS.findIndex((l) => l.id === flt);
    const n = STORY_LOOKS[(i + dir + STORY_LOOKS.length) % STORY_LOOKS.length];
    setFlt(n.id);
    setLookToast(n.label);
  };

  // ── text ──
  const newText = () => {
    if (txts.length >= MAX_TEXTS) return;
    setTool(null);
    setEditing({ index: -1, draft: { t: "", x: 50, y: 42, s: 8, c: "#ffffff", st: "classic" } });
  };
  const commitText = () => {
    if (!editing) return;
    const t = editing.draft.t.trim().slice(0, MAX_CHARS);
    setTxts((list) => {
      const next = [...list];
      if (editing.index < 0) {
        if (t) next.push({ ...editing.draft, t });
      } else if (t) next[editing.index] = { ...editing.draft, t };
      else next.splice(editing.index, 1);
      return next;
    });
    setEditing(null);
  };

  // ── stickers: drag, pinch, tap to resize, drop on the bin ──
  const addSticker = (k: string) => {
    // Fan new ones out a little, so they don't land exactly on each other.
    const n = stk.length;
    setStk([...stk, { k, x: 50 + ((n * 9) % 27) - 9, y: 50 + ((n * 7) % 21) - 7, s: k.startsWith("e:") ? 24 : 36, r: 0 }]);
    setStkSel(n);
    setTool("sticker");
  };
  const patchSticker = (index: number, patch: Partial<StorySticker>) => setStk((list) => list.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  const removeSticker = (index: number) => {
    setStk((list) => list.filter((_, i) => i !== index));
    setTool(null);
  };
  const dragSticker = (index: number, e: React.PointerEvent) => {
    e.stopPropagation();
    const frame = frameRef.current?.getBoundingClientRect();
    if (!frame) return;
    let overTrash = false;
    stickerGesture(e, frame, stk[index], {
      move: (next, at) => {
        overTrash = inBin(frame, at.x, at.y);
        setDragging({ index, sticker: true, overTrash });
        patchSticker(index, next);
      },
      end: (moved) => {
        setDragging(null);
        if (overTrash) return removeSticker(index);
        setStkSel(index);
        if (!moved) setTool("sticker");
      },
    });
  };

  // ── drag a text; drop on the bin to delete; tap to edit ──
  const startDrag = (index: number, e: React.PointerEvent) => {
    e.stopPropagation();
    const frame = frameRef.current?.getBoundingClientRect();
    if (!frame) return;
    const start = { x: e.clientX, y: e.clientY };
    const orig = { x: txts[index].x, y: txts[index].y };
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true;
      const x = Math.min(98, Math.max(2, orig.x + (dx / frame.width) * 100));
      const y = Math.min(98, Math.max(2, orig.y + (dy / frame.height) * 100));
      const overTrash = inBin(frame, ev.clientX, ev.clientY);
      setDragging({ index, overTrash });
      setTxts((list) => list.map((t, i) => (i === index ? { ...t, x, y } : t)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setDragging((d) => {
        if (d?.overTrash) setTxts((list) => list.filter((_, i) => i !== index));
        return null;
      });
      if (!moved) setEditing({ index, draft: { ...txts[index] } });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  // ── swipe the picture to change filter ──
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const share = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onShare({
        txts,
        stk,
        flt: flt !== "none" ? flt : undefined,
        fx: fx !== "none" ? fx : undefined,
        m18: nsfw || undefined,
        audio: sound ? { id: sound.id, url: sound.audioUrl, title: sound.title, artist: sound.artist, start: soundStart || undefined } : undefined,
        mentions: mentionsIn(txts),
      });
    } finally {
      setBusy(false);
    }
  };

  // How much of the song the story plays.
  const videoSeconds = (source.end ?? source.dur ?? 0) - (source.start ?? 0);
  const musicSeconds = source.kind === "video" && videoSeconds > 0 ? videoSeconds : STORY_MUSIC_SECONDS;
  const shownMusic = music ?? sound;
  const playing = music && !musicInVideo ? { url: music.url, start: music.start ?? 0 } : sound ? { url: sound.audioUrl, start: soundStart } : null;

  const filterCss = look?.filter;
  const media = useMemo(() => {
    if (source.kind === "text")
      return (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-rouge-700 via-rouge-900 to-black px-[8%]">
          <p className="whitespace-pre-wrap break-words text-center font-medium leading-relaxed text-white" style={{ fontSize: "5.5cqw" }}>
            {source.txt}
          </p>
        </div>
      );
    if (source.kind === "video")
      return source.url ? (
        <video src={source.url} className="h-full w-full object-contain" autoPlay muted loop playsInline />
      ) : (
        <MediaVideo refUri={source.refUri!} poster={source.poster} className="h-full w-full object-contain" autoPlay muted loop playsInline controls={false} clipStart={source.start} clipEnd={source.end} />
      );
    return source.url ? (
      <img src={source.url} alt="" className="h-full w-full object-contain" />
    ) : (
      <MediaImage refUri={source.refUri!} width={feedImageWidth()} alt="" className="h-full w-full object-contain" />
    );
  }, [source]);

  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col bg-black text-white" data-testid="story-studio">
      <div className="relative flex min-h-0 flex-1 items-center justify-center pt-[var(--safe-top)]">
        <StoryFrame className="relative select-none overflow-hidden rounded-2xl bg-neutral-950 [-webkit-user-select:none]">
          <div
            ref={frameRef}
            className="absolute inset-0"
            style={{ touchAction: "none" }}
            onPointerDown={(e) => {
              swipe.current = { x: e.clientX, y: e.clientY };
              if (tool === "sticker") setTool(null);
            }}
            onPointerUp={(e) => {
              const s = swipe.current;
              swipe.current = null;
              if (!s) return;
              const dx = e.clientX - s.x;
              if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - s.y) * 1.5) stepLook(dx < 0 ? 1 : -1);
            }}
          >
            <div className="absolute inset-0" style={{ filter: filterCss }}>
              {media}
            </div>
            <StoryOverlay
              flt={flt}
              fx={fx}
              txts={editing ? txts.filter((_, i) => i !== editing.index) : txts}
              stk={stk}
              renderSticker={(st, i, node) => (
                <div
                  key={i}
                  role="button"
                  aria-label={stickerLabel(st.k)}
                  data-testid="studio-sticker"
                  className={cn(
                    "absolute -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none select-none",
                    tool === "sticker" && stkSel === i && !dragging && "rounded-lg outline-dashed outline-1 outline-offset-4 outline-white/70",
                    dragging?.sticker && dragging.index === i && dragging.overTrash && "scale-75 opacity-60",
                  )}
                  style={{ left: `${st.x}%`, top: `${st.y}%` }}
                  onPointerDown={(e) => dragSticker(i, e)}
                >
                  {node}
                </div>
              )}
              renderText={(tx, i, node) => (
                <div
                  key={i}
                  role="button"
                  data-testid="studio-text"
                  className={cn(
                    "absolute max-w-[90%] -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none select-none",
                    dragging?.index === i && !dragging.sticker && dragging.overTrash && "scale-75 opacity-60",
                  )}
                  style={{ left: `${tx.x}%`, top: `${tx.y}%` }}
                  onPointerDown={(e) => startDrag(i, e)}
                >
                  {node}
                </div>
              )}
            />
          </div>

          {lookToast && (
            <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-2xl font-semibold drop-shadow-lg">
              {lookToast}
            </div>
          )}

          {/* bin while dragging */}
          {dragging && (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
              <div className={cn("rounded-full border-2 p-3 transition", dragging.overTrash ? "scale-125 border-red-400 bg-red-500/60" : "border-white/70 bg-black/40")}>
                <Trash2 className="h-5 w-5" />
              </div>
            </div>
          )}

          {/* top bar */}
          {!dragging && (
            <div className="absolute inset-x-0 top-0 flex items-start justify-between p-3">
              <div>
                <button onClick={onClose} disabled={busy} className="rounded-full bg-black/45 p-2 backdrop-blur" aria-label="Close">
                  <X className="h-5 w-5" />
                </button>
                {source.label && <div className="mt-2 w-fit max-w-[60vw] truncate rounded-full bg-black/45 px-2.5 py-1 text-xs backdrop-blur">{source.label}</div>}
                {shownMusic && (
                  <div className="mt-2 flex w-fit max-w-[60vw] items-center gap-1.5 rounded-full bg-black/45 px-2.5 py-1 text-xs backdrop-blur" data-testid="studio-music">
                    <Music2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {shownMusic.title || "Music"}
                      {shownMusic.artist ? ` · ${shownMusic.artist}` : ""}
                    </span>
                  </div>
                )}
              </div>
              <div className="flex flex-col items-end gap-2.5">
                <ToolButton label="Text" onClick={newText} disabled={txts.length >= MAX_TEXTS}>
                  <Type className="h-5 w-5" />
                </ToolButton>
                <ToolButton label="Stickers" active={tool === "sticker"} onClick={() => setStkPicking(true)} disabled={stk.length >= MAX_STICKERS}>
                  <Sticker className="h-5 w-5" />
                </ToolButton>
                {!music && (
                  <ToolButton
                    label="Music"
                    active={tool === "music"}
                    onClick={() => (sound ? setTool((t) => (t === "music" ? null : "music")) : setPicking(true))}
                  >
                    <Music2 className="h-5 w-5" />
                  </ToolButton>
                )}
                <ToolButton label="Filters" active={tool === "filters"} onClick={() => setTool((t) => (t === "filters" ? null : "filters"))}>
                  <Wand2 className="h-5 w-5" />
                </ToolButton>
                <ToolButton label="Effects" active={tool === "effects"} onClick={() => setTool((t) => (t === "effects" ? null : "effects"))}>
                  <Sparkles className="h-5 w-5" />
                </ToolButton>
              </div>
            </div>
          )}
        </StoryFrame>
      </div>

      {/* bottom: tool strip + share */}
      <div className="relative shrink-0 px-3 pb-[calc(var(--safe-bottom)+0.75rem)] pt-2">
        {tool === "music" && sound && (
          // Over the picture, so the frame keeps its size.
          <div className="absolute inset-x-3 bottom-full rounded-2xl bg-black/80 p-2 backdrop-blur" data-testid="studio-music-bar">
            <MusicAlignBar
              audioDur={audioDur}
              clipDur={Math.min(musicSeconds, audioDur || musicSeconds)}
              soundStart={soundStart}
              onChangeStart={setSoundStart}
              title={sound.title}
              artist={sound.artist}
              peaks={sound.waveform}
            />
            <div className="mt-2 flex items-center gap-2 px-1 pb-1 text-xs">
              <button onClick={() => setPicking(true)} className="rounded-full bg-white/10 px-3 py-1.5 font-semibold">
                Change
              </button>
              <button
                onClick={() => {
                  setSound(null);
                  setTool(null);
                }}
                className="rounded-full bg-white/10 px-3 py-1.5 font-semibold"
              >
                Remove
              </button>
              {source.kind === "video" && <span className="text-white/60">Plays instead of the video's sound</span>}
            </div>
          </div>
        )}
        {tool === "sticker" && stk[stkSel] && (
          <div className="absolute inset-x-3 bottom-full rounded-2xl bg-black/80 p-3 backdrop-blur">
            <StickerControls
              size={stk[stkSel].s}
              rot={stk[stkSel].r ?? 0}
              onChange={(p) => patchSticker(stkSel, { ...(p.size != null && { s: p.size }), ...(p.rot != null && { r: p.rot }) })}
              onDelete={() => removeSticker(stkSel)}
            />
          </div>
        )}
        {tool === "filters" && (
          <Strip>
            {STORY_LOOKS.map((l) => (
              <Chip key={l.id} active={flt === l.id} onClick={() => setFlt(l.id)} testId={`look-${l.id}`}>
                <span
                  className="block h-9 w-9 rounded-lg bg-gradient-to-br from-fuchsia-500 via-sky-400 to-amber-300"
                  style={{ filter: l.filter }}
                />
                {l.label}
              </Chip>
            ))}
          </Strip>
        )}
        {tool === "effects" && (
          <Strip>
            {STORY_EFFECTS.map((e) => (
              <Chip key={e.id} active={fx === e.id} onClick={() => setFx(e.id)} testId={`fx-${e.id}`}>
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-lg">{e.icon}</span>
                {e.label}
              </Chip>
            ))}
          </Strip>
        )}
        <div className="flex items-center justify-end gap-3">
          <button
            onClick={() => setNsfw((v) => !v)}
            disabled={busy || alreadyNsfw}
            aria-pressed={nsfw}
            data-testid="studio-nsfw"
            className={cn("mr-auto flex shrink-0 items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold", nsfw ? "bg-rouge-600" : "bg-white/10 text-white/80")}
          >
            <ShieldAlert className="h-4 w-4" /> {nsfw ? "NSFW (18+) on" : "NSFW (18+)"}
          </button>
          {busy && busyLabel && <span className="truncate text-xs text-white/70">{busyLabel}</span>}
          <button
            onClick={share}
            disabled={busy || !ready}
            data-testid="studio-share"
            className="flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black disabled:opacity-60"
          >
            {busy || !ready ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Your story
          </button>
        </div>
      </div>

      {playing && (
        <StudioMusic key={playing.url} url={playing.url} start={playing.start} seconds={musicSeconds} paused={picking} onDuration={setAudioDur} />
      )}
      {stkPicking && <StickerPicker onSelect={addSticker} onClose={() => setStkPicking(false)} />}
      {picking && (
        <SoundPicker
          layer="z-[90]"
          selectedId={sound?.id}
          onSelect={(s) => {
            setSound(s);
            setSoundStart(s?.previewStart ?? 0);
            setAudioDur(s?.duration ?? 0);
            setTool(s ? "music" : null);
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {editing && (
        <TextEditor
          draft={editing.draft}
          onChange={(draft) => setEditing((e) => (e ? { ...e, draft } : e))}
          onDone={commitText}
        />
      )}
    </div>,
    document.body,
  );
}

/** Plays the story's part of the song on a loop while you edit. */
function StudioMusic({ url, start, seconds, paused, onDuration }: { url: string; start: number; seconds: number; paused: boolean; onDuration: (s: number) => void }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const cue = () => {
    const a = ref.current;
    if (a && a.readyState >= 1) a.currentTime = start;
  };
  useEffect(cue, [start]);
  useEffect(() => {
    if (paused) ref.current?.pause();
    else ref.current?.play().catch(() => {});
  }, [paused]);
  return (
    <audio
      ref={ref}
      src={url}
      loop
      preload="auto"
      onLoadedMetadata={(e) => {
        onDuration(e.currentTarget.duration || 0);
        cue();
      }}
      onTimeUpdate={(e) => e.currentTarget.currentTime >= start + seconds && cue()}
    />
  );
}

function ToolButton({ children, label, onClick, active, disabled }: { children: React.ReactNode; label: string; onClick: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn("flex items-center gap-2 rounded-full p-2 backdrop-blur disabled:opacity-40", active ? "bg-white text-black" : "bg-black/45")}
    >
      {children}
    </button>
  );
}

function Strip({ children }: { children: React.ReactNode }) {
  return <div className="-mx-3 mb-2 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none]">{children}</div>;
}

function Chip({ children, active, onClick, testId }: { children: React.ReactNode; active: boolean; onClick: () => void; testId?: string }) {
  return (
    <button
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "flex w-16 shrink-0 flex-col items-center gap-1 rounded-xl p-1 text-[11px] leading-tight",
        active ? "bg-white/15 font-semibold ring-2 ring-white" : "text-white/80",
      )}
    >
      {children}
    </button>
  );
}

/** Full-screen text entry with live style/colour/size. */
function TextEditor({ draft, onChange, onDone }: { draft: StoryText; onChange: (d: StoryText) => void; onDone: () => void }) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const cycleStyle = () => {
    const i = STORY_TEXT_STYLES.findIndex((s) => s.id === (draft.st || "classic"));
    onChange({ ...draft, st: STORY_TEXT_STYLES[(i + 1) % STORY_TEXT_STYLES.length].id });
  };
  const styleLabel = STORY_TEXT_STYLES.find((s) => s.id === (draft.st || "classic"))?.label;
  return (
    <div className="fixed inset-0 z-[90] flex flex-col bg-black/70 backdrop-blur-sm" data-testid="text-editor">
      <div className="flex items-center justify-between p-3 pt-[calc(var(--safe-top)+0.75rem)]">
        <button onClick={cycleStyle} className="rounded-full border border-white/60 px-3 py-1.5 text-sm font-semibold" data-testid="text-style">
          {styleLabel}
        </button>
        <button onClick={onDone} className="flex items-center gap-1 rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-black" data-testid="text-done">
          <Check className="h-4 w-4" /> Done
        </button>
      </div>
      <div className="flex flex-1 items-center justify-center px-4" style={{ containerType: "inline-size" }}>
        <div className="relative w-full max-w-[min(100%,56.25dvh)]" style={{ containerType: "inline-size" }}>
          {/* Live preview with the real style; the textarea sits on top, transparent. */}
          <div className="pointer-events-none flex min-h-[2em] justify-center">
            <span className={storyTextClass(draft.st)} style={{ ...storyTextStyle(draft), opacity: draft.t ? 1 : 0.4 }}>
              {draft.t || "Type something"}
            </span>
          </div>
          <textarea
            ref={ref}
            value={draft.t}
            maxLength={MAX_CHARS}
            onChange={(e) => onChange({ ...draft, t: e.target.value })}
            aria-label="Story text"
            data-testid="text-input"
            className="absolute inset-0 resize-none bg-transparent text-center text-transparent caret-white outline-none"
            style={{ fontSize: `${draft.s ?? 8}cqw`, lineHeight: 1.15 }}
          />
        </div>
      </div>
      <div className="space-y-3 p-3 pb-[calc(var(--safe-bottom)+0.75rem)]">
        <input
          type="range"
          min={4}
          max={16}
          step={0.5}
          value={draft.s ?? 8}
          onChange={(e) => onChange({ ...draft, s: Number(e.target.value) })}
          aria-label="Text size"
          className="w-full accent-white"
        />
        <div className="flex justify-center gap-2.5">
          {STORY_TEXT_COLORS.map((c) => (
            <button
              key={c}
              onClick={() => onChange({ ...draft, c })}
              aria-label={`Colour ${c}`}
              className={cn("h-7 w-7 rounded-full border-2", (draft.c || "#ffffff") === c ? "border-white scale-110" : "border-white/40")}
              style={{ background: c }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
