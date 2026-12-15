import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, ChevronDown, Copy, ImagePlus, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/Toast";
import {
  GalleryDeniedError,
  listAlbums,
  listMedia,
  loadGalleryFile,
  type GalleryAlbum,
  type GalleryItem,
  type GalleryKind,
} from "@/lib/gallery";

const PAGE = 60;
const MAX_ITEMS = 900;

/**
 * Instagram-style library grid: album switcher, newest-first thumbnails,
 * tap to pick (or multi-select for carousels). Native iOS only — see
 * lib/gallery.ts. `onBrowse` opens the system picker as a fallback.
 */
export default function GalleryPicker({
  kind,
  max,
  onPick,
  onBrowse,
  onCamera,
}: {
  kind: GalleryKind;
  /** How many can be picked at once (1 = single tap picks). */
  max: number;
  onPick: (files: File[]) => void;
  onBrowse: () => void;
  onCamera?: () => void;
}) {
  const { toast } = useToast();
  const [albums, setAlbums] = useState<GalleryAlbum[]>([]);
  const [albumId, setAlbumId] = useState<string>("");
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [quantity, setQuantity] = useState(PAGE);
  const [loading, setLoading] = useState(true);
  const [deniedAccess, setDeniedAccess] = useState(false);
  const [multi, setMulti] = useState(false);
  const [selected, setSelected] = useState<GalleryItem[]>([]);
  const [opening, setOpening] = useState(false);
  const exhausted = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listAlbums()
      .then(setAlbums)
      .catch((e) => {
        if (e instanceof GalleryDeniedError) setDeniedAccess(true);
      });
  }, []);

  useEffect(() => {
    let live = true;
    setLoading(true);
    listMedia({ albumId: albumId || undefined, kind, quantity })
      .then((list) => {
        if (!live) return;
        exhausted.current = list.length < quantity;
        setItems(list);
      })
      .catch((e) => {
        if (!live) return;
        if (e instanceof GalleryDeniedError) setDeniedAccess(true);
        else toast(e instanceof Error ? e.message : "Couldn't load your photos", "error");
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [albumId, kind, quantity, toast]);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el || loading || exhausted.current || quantity >= MAX_ITEMS) return;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 300) {
      setQuantity((q) => Math.min(MAX_ITEMS, q + PAGE));
    }
  }, [loading, quantity]);

  function switchAlbum(id: string) {
    setAlbumId(id);
    setQuantity(PAGE);
    exhausted.current = false;
    scroller.current?.scrollTo({ top: 0 });
  }

  async function open(list: GalleryItem[]) {
    if (!list.length || opening) return;
    setOpening(true);
    try {
      const files = await Promise.all(list.map(loadGalleryFile));
      onPick(files);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't open that photo", "error");
    } finally {
      setOpening(false);
    }
  }

  function tap(item: GalleryItem) {
    if (!multi) {
      void open([item]);
      return;
    }
    if (item.isVideo) {
      toast("Multi-photo posts are photos only — turn off Select to post a video", "error");
      return;
    }
    setSelected((prev) => {
      if (prev.some((p) => p.id === item.id)) return prev.filter((p) => p.id !== item.id);
      if (prev.length >= max) {
        toast(`Up to ${max} photos`, "error");
        return prev;
      }
      return [...prev, item];
    });
  }

  if (deniedAccess) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-ink-border px-6 py-10 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
          <ImagePlus className="h-7 w-7" />
        </div>
        <p className="font-medium">See your photos here</p>
        <p className="text-sm text-ink-muted">
          Allow access to all photos in Settings › RouGee › Photos to browse your library in the
          app. You can still pick photos one at a time.
        </p>
        <button type="button" onClick={onBrowse} className="btn-primary mt-1 px-5 py-2">
          Choose from library
        </button>
      </div>
    );
  }

  return (
    <div className="relative" data-testid="gallery-picker">
      <div className="mb-2 flex items-center gap-2">
        <label className="relative flex min-w-0 items-center gap-1 font-semibold">
          <span className="truncate">
            {albums.find((a) => a.id === albumId)?.name ?? "Recents"}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0" />
          <select
            aria-label="Album"
            value={albumId}
            onChange={(e) => switchAlbum(e.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
          >
            <option value="">Recents</option>
            {albums.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <div className="ml-auto flex items-center gap-2">
          {onCamera && !multi && (
            <button
              type="button"
              onClick={onCamera}
              data-testid="gallery-camera"
              className="flex items-center gap-1 rounded-full bg-rouge-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Camera className="h-3.5 w-3.5" />
              Camera
            </button>
          )}
          {max > 1 && (
            <button
              type="button"
              onClick={() => {
                setMulti((m) => !m);
                setSelected([]);
              }}
              className={cn(
                "flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold",
                multi ? "bg-rouge-600 text-white" : "bg-ink-soft text-white",
              )}
            >
              <Copy className="h-3.5 w-3.5" />
              Select
            </button>
          )}
          {multi && (
            <button
              type="button"
              disabled={!selected.length || opening}
              onClick={() => open(selected)}
              className="btn-primary px-4 py-1.5 text-sm disabled:opacity-50"
            >
              Next{selected.length ? ` (${selected.length})` : ""}
            </button>
          )}
        </div>
      </div>

      <div
        ref={scroller}
        onScroll={onScroll}
        className="-mx-1 max-h-[56vh] overflow-y-auto overscroll-contain"
      >
        <div className="grid grid-cols-4 gap-0.5 px-1">
          {onCamera && (
            <button
              type="button"
              onClick={onCamera}
              aria-label="Camera"
              className="flex aspect-square items-center justify-center bg-ink-soft text-white"
            >
              <Camera className="h-7 w-7" />
            </button>
          )}
          {items.map((item) => {
            const n = selected.findIndex((s) => s.id === item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => tap(item)}
                className="relative aspect-square overflow-hidden bg-ink-soft"
              >
                <img
                  src={item.thumb}
                  alt=""
                  loading="lazy"
                  className={cn("h-full w-full object-cover", n >= 0 && "opacity-70")}
                />
                {item.isVideo && item.duration != null && (
                  <span className="absolute bottom-1 right-1 rounded bg-black/60 px-1 text-[10px] font-semibold text-white">
                    {fmt(item.duration)}
                  </span>
                )}
                {multi && (
                  <span
                    className={cn(
                      "absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white text-[11px] font-bold",
                      n >= 0 ? "bg-rouge-600 text-white" : "bg-black/30",
                    )}
                  >
                    {n >= 0 ? n + 1 : ""}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {!loading && !items.length && (
          <p className="py-10 text-center text-sm text-ink-muted">Nothing here yet.</p>
        )}
        {loading && (
          <div className="flex justify-center py-6 text-ink-muted">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={onBrowse}
        className="mt-2 w-full py-1 text-center text-xs text-ink-muted hover:text-white"
      >
        Browse files instead
      </button>

      {opening && (
        <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/50">
          <Loader2 className="h-7 w-7 animate-spin text-white" />
        </div>
      )}
    </div>
  );
}

function fmt(sec: number): string {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
