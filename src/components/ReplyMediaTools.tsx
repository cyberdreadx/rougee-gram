import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImagePlus, Loader2, X } from "lucide-react";
import GifPicker from "./GifPicker";
import { useToast } from "./Toast";
import { attachmentPreview, prepareReplyImage, type ReplyAttachment } from "@/lib/replyMedia";
import { cn } from "@/lib/utils";

/** Photo + GIF buttons for Bluesky / Nostr reply boxes. */
export function ReplyMediaButtons({
  value,
  onChange,
  disabled,
  className,
}: {
  value: ReplyAttachment | null;
  onChange: (a: ReplyAttachment | null) => void;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [gifs, setGifs] = useState(false);
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();

  async function pick(f: File) {
    if (!f.type.startsWith("image/")) return;
    setBusy(true);
    try {
      if (value?.kind === "image") URL.revokeObjectURL(value.preview);
      onChange(await prepareReplyImage(f));
    } catch {
      toast(t("post.attachFailed", "Couldn't attach that photo."), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onMouseDown={keepFocus}
        onClick={() => file.current?.click()}
        disabled={disabled || busy}
        data-testid="reply-photo"
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/10 disabled:opacity-50",
          className,
        )}
        aria-label={t("post.addPhoto", "Add photo")}
      >
        {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
      </button>
      <button
        type="button"
        onMouseDown={keepFocus}
        onClick={() => setGifs(true)}
        disabled={disabled}
        data-testid="reply-gif"
        className={cn(
          "flex h-9 shrink-0 items-center justify-center rounded-full px-1.5 text-white/80 hover:bg-white/10 disabled:opacity-50",
          className,
        )}
        aria-label={t("post.addGif", "Add GIF")}
      >
        <span className="rounded-[5px] border-[1.5px] border-current px-1 text-[10px] font-bold leading-[14px]">
          {t("post.gif", "GIF")}
        </span>
      </button>
      <input
        ref={file}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void pick(f);
          e.target.value = "";
        }}
      />
      {gifs && (
        <GifPicker
          onSelect={(url, dims) => {
            if (value?.kind === "image") URL.revokeObjectURL(value.preview);
            onChange({ kind: "gif", url, w: dims?.w, h: dims?.h });
          }}
          onClose={() => setGifs(false)}
        />
      )}
    </>
  );
}

/** Thumbnail of the picked photo/GIF with a remove button. */
export function ReplyMediaPreview({
  value,
  onRemove,
  className,
}: {
  value: ReplyAttachment | null;
  onRemove: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!value) return null;
  return (
    <div className={cn("relative inline-block", className)} data-testid="reply-attachment">
      <img src={attachmentPreview(value)} alt="" className="max-h-28 rounded-xl" />
      <button
        type="button"
        onClick={onRemove}
        className="absolute -right-2 -top-2 rounded-full bg-black/70 p-1 text-white"
        aria-label={t("post.removeAttachment", "Remove")}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/** Images inside a reply row (tap opens full size in a new view). */
export function ReplyImages({ urls, onOpen }: { urls: string[]; onOpen?: (url: string) => void }) {
  if (!urls.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {urls.slice(0, 4).map((u) => (
        <button key={u} type="button" onClick={() => onOpen?.(u)} className="block">
          <img
            src={u}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="max-h-48 max-w-[220px] rounded-xl object-cover"
            onError={(e) => (e.currentTarget.style.display = "none")}
          />
        </button>
      ))}
    </div>
  );
}
