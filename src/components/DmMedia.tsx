import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Lock, X } from "lucide-react";
import GifPicker from "./GifPicker";
import { useToast } from "./Toast";
import {
  openEncryptedFile,
  parseDmMedia,
  prepareDmFile,
  releaseAttachment,
  type DmAttachment,
  type DmMedia,
  STORY_REPLY_PREFIX,
} from "@/lib/dmMedia";
import { proxiedImage, onProxyError } from "@/lib/imageProxy";
import { cn } from "@/lib/utils";
import { sharedPost } from "@/lib/internalLinks";
import SharedPostCard from "./SharedPostCard";

/** Photo/video + GIF buttons for a chat composer. */
export function DmAttachButtons({
  onPick,
  disabled,
}: {
  onPick: (a: DmAttachment) => void;
  disabled?: boolean;
}) {
  const { toast } = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [gifs, setGifs] = useState(false);

  async function pick(f: File) {
    setBusy(true);
    try {
      onPick(await prepareDmFile(f));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't attach that.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => file.current?.click()}
        disabled={disabled || busy}
        data-testid="dm-attach"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/10 disabled:opacity-50"
        aria-label="Send a photo or video"
      >
        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
      </button>
      <button
        type="button"
        onClick={() => setGifs(true)}
        disabled={disabled}
        data-testid="dm-gif"
        className="flex h-9 shrink-0 items-center justify-center rounded-full px-1.5 text-white/80 hover:bg-white/10 disabled:opacity-50"
        aria-label="Send a GIF"
      >
        <span className="rounded-[5px] border-[1.5px] border-current px-1 text-[10px] font-bold leading-[14px]">GIF</span>
      </button>
      <input
        ref={file}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void pick(f);
          e.target.value = "";
        }}
      />
      {gifs && <GifPicker onSelect={(url) => onPick({ kind: "gif", url })} onClose={() => setGifs(false)} />}
    </>
  );
}

/** The picked photo/video/GIF above the composer, before sending. */
export function DmAttachPreview({
  value,
  onRemove,
  sending,
  encrypted,
}: {
  value: DmAttachment | null;
  onRemove: () => void;
  sending?: boolean;
  /** Shows the lock note (RouGee and Nostr chats). */
  encrypted?: boolean;
}) {
  if (!value) return null;
  return (
    <div className="mx-auto mb-2 flex max-w-[620px] items-end gap-2 px-2" data-testid="dm-attachment">
      <div className="relative">
        {value.kind === "video" ? (
          <video src={value.preview} muted playsInline className="max-h-32 rounded-xl" />
        ) : (
          <img src={value.kind === "gif" ? value.url : value.preview} alt="" className="max-h-32 rounded-xl" />
        )}
        {sending ? (
          <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/50">
            <Loader2 className="h-5 w-5 animate-spin text-white" />
          </span>
        ) : (
          <button
            type="button"
            onClick={() => {
              releaseAttachment(value);
              onRemove();
            }}
            className="absolute -right-2 -top-2 rounded-full bg-black/70 p-1 text-white"
            aria-label="Remove"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {encrypted && value.kind !== "gif" && (
        <span className="flex items-center gap-1 pb-1 text-[11px] text-ink-muted">
          <Lock className="h-3 w-3" /> Sent encrypted
        </span>
      )}
    </div>
  );
}

/** Media grows after it loads; keep the newest message in view if you were at the bottom. */
function settle(el: HTMLElement) {
  const doc = document.documentElement;
  const nearEnd = doc.scrollHeight - (window.scrollY + window.innerHeight) < el.offsetHeight + 240;
  if (nearEnd) window.scrollTo({ top: doc.scrollHeight });
  const box = el.closest(".overflow-y-auto");
  if (box && box.scrollHeight - (box.scrollTop + box.clientHeight) < el.offsetHeight + 240) box.scrollTop = box.scrollHeight;
}

function EncryptedMedia({ m, onOpen }: { m: Extract<DmMedia, { kind: "encrypted" }>; onOpen: (url: string) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    openEncryptedFile(m.file)
      .then((u) => alive && setUrl(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [m.file]);
  const ratio = m.file.w && m.file.h ? m.file.w / m.file.h : m.video ? 9 / 16 : 1;
  if (failed) return <p className="text-xs italic opacity-70">{m.video ? "Video" : "Photo"} unavailable</p>;
  if (!url)
    return (
      <div
        className="flex w-48 max-w-full items-center justify-center rounded-xl bg-black/20"
        style={{ aspectRatio: String(ratio) }}
      >
        <Loader2 className="h-5 w-5 animate-spin opacity-70" />
      </div>
    );
  return m.video ? (
    <video src={url} controls playsInline preload="metadata" onLoadedMetadata={(e) => settle(e.currentTarget)} className="max-h-80 max-w-full rounded-xl" />
  ) : (
    <button type="button" onClick={() => onOpen(url)} className="block">
      <img src={url} alt="" onLoad={(e) => settle(e.currentTarget)} className="max-h-80 max-w-full rounded-xl" />
    </button>
  );
}

/**
 * A message's content: its photo / video / GIF when the message is one,
 * otherwise the text.
 */
export function DmMessageBody({ text, className, mine }: { text: string; className?: string; mine?: boolean }) {
  const media = parseDmMedia(text);
  const [zoom, setZoom] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const shared = sharedPost(text);
  if (shared) return <SharedPostCard post={shared} />;
  if (!media || broken) {
    // Story replies carry a first line saying so; show it as a small label.
    const story = text.startsWith(STORY_REPLY_PREFIX + "\n");
    return (
      <>
        {story && <div className="mb-0.5 text-[11px] opacity-70">Replied to {mine ? "their" : "your"} story</div>}
        <p className={cn("whitespace-pre-wrap break-words", className)}>
          {story ? text.slice(STORY_REPLY_PREFIX.length + 1) : text}
        </p>
      </>
    );
  }
  return (
    <div data-testid="dm-media" data-kind={media.kind}>
      {media.kind === "encrypted" ? (
        <EncryptedMedia m={media} onOpen={setZoom} />
      ) : media.kind === "video" ? (
        <video src={media.url} controls playsInline preload="metadata" onLoadedMetadata={(e) => settle(e.currentTarget)} className="max-h-80 max-w-full rounded-xl" />
      ) : (
        <button type="button" onClick={() => setZoom(media.url)} className="block">
          <img
            src={proxiedImage(media.url, 480)}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="max-h-80 max-w-full rounded-xl"
            onLoad={(e) => settle(e.currentTarget)}
            onError={(e) => onProxyError(e.currentTarget, media.url) || setBroken(true)}
          />
        </button>
      )}
      {zoom && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/90 p-3"
          onClick={() => setZoom(null)}
        >
          <img src={zoom} alt="" className="max-h-full max-w-full rounded-lg object-contain" />
        </div>
      )}
    </div>
  );
}
