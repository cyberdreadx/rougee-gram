import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Search, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { EMOJI_STICKERS, ROUGEE_STICKERS, STICKER_MAX, STICKER_MIN, stickerEmoji, stickerLabel, stickerSrc } from "@/lib/stickers";
import { GIPHY_KEY } from "./GifPicker";
import Modal from "./Modal";

/** A sticker at `width` (any CSS length). `still` = no animation (photos). */
export function StickerArt({ k, width, rot = 0, still }: { k: string; width: string; rot?: number; still?: boolean }) {
  const src = stickerSrc(k, still);
  const style = { transform: rot ? `rotate(${rot}deg)` : undefined };
  if (!src)
    return (
      <span className="block select-none text-center leading-none" style={{ ...style, fontSize: width }}>
        {stickerEmoji(k)}
      </span>
    );
  return <img src={src} alt={stickerLabel(k)} draggable={false} className="block h-auto max-w-none select-none" style={{ ...style, width }} />;
}

/** Size, turn and delete for the picked sticker (pinching works too). */
export function StickerControls({
  size,
  rot,
  onChange,
  onDelete,
}: {
  size: number;
  rot: number;
  onChange: (patch: { size?: number; rot?: number }) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-3 text-xs" data-testid="sticker-controls">
      <div className="min-w-0 flex-1 space-y-2">
        <label className="flex items-center gap-3">
          <span className="w-10 shrink-0">{t("sticker.size", "Size")}</span>
          <input type="range" min={STICKER_MIN} max={STICKER_MAX} step={0.5} value={size} onChange={(e) => onChange({ size: Number(e.target.value) })} className="w-full accent-rouge-500" />
        </label>
        <label className="flex items-center gap-3">
          <span className="w-10 shrink-0">{t("sticker.turn", "Turn")}</span>
          <input type="range" min={-180} max={180} value={rot} onChange={(e) => onChange({ rot: Number(e.target.value) })} className="w-full accent-rouge-500" />
        </label>
      </div>
      <button onClick={onDelete} className="rounded-full bg-white/10 p-3" aria-label={t("sticker.delete", "Delete sticker")}>
        <Trash2 className="h-4 w-4" />
      </button>
    </div>
  );
}

type Tab = "rougee" | "emoji" | "giphy";

/** Pick a sticker: RouGee's pack, emoji, or GIPHY search. */
export default function StickerPicker({ onSelect, onClose }: { onSelect: (k: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("rougee");
  const pick = (k: string) => {
    onSelect(k);
    onClose();
  };
  return (
    <Modal onClose={onClose} title={t("sticker.title", "Stickers")} layer="z-[90]">
      <div className="mb-3 flex gap-1 rounded-full bg-ink-soft p-1 text-sm font-semibold" role="tablist">
        {(
          [
            ["rougee", "RouGee"],
            ["emoji", t("sticker.emoji", "Emoji")],
            ["giphy", "GIPHY"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("flex-1 rounded-full py-2", tab === id ? "bg-white/15" : "text-ink-muted")}>
            {label}
          </button>
        ))}
      </div>
      <div className="h-[46vh] overflow-y-auto overscroll-contain">
        {tab === "rougee" && (
          <div className="grid grid-cols-4 gap-2">
            {Object.keys(ROUGEE_STICKERS).map((id) => (
              <button key={id} onClick={() => pick(`rg:${id}`)} data-testid={`sticker-${id}`} className="flex aspect-square items-center justify-center rounded-xl p-2 active:bg-white/10">
                <img src={stickerSrc(`rg:${id}`)!} alt={ROUGEE_STICKERS[id].label} className="max-h-full max-w-full" />
              </button>
            ))}
          </div>
        )}
        {tab === "emoji" && (
          <div className="grid grid-cols-6 gap-1">
            {EMOJI_STICKERS.map((c) => (
              <button key={c} onClick={() => pick(`e:${c}`)} className="flex aspect-square items-center justify-center rounded-xl text-4xl leading-none active:bg-white/10">
                {c}
              </button>
            ))}
          </div>
        )}
        {tab === "giphy" && <Giphy onPick={pick} />}
      </div>
    </Modal>
  );
}

function Giphy({ onPick }: { onPick: (k: string) => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [ids, setIds] = useState<string[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const stop = new AbortController();
    const timer = setTimeout(
      async () => {
        setIds(null);
        setError(false);
        try {
          const params = new URLSearchParams({ api_key: GIPHY_KEY, limit: "30", rating: "pg-13" });
          if (q.trim()) params.set("q", q.trim());
          const res = await fetch(`https://api.giphy.com/v1/stickers/${q.trim() ? "search" : "trending"}?${params}`, { signal: stop.signal });
          if (!res.ok) throw new Error();
          const d = (await res.json()) as { data?: { id: string }[] };
          setIds((d.data ?? []).map((g) => g.id).filter((id) => /^[A-Za-z0-9]{4,40}$/.test(id)));
        } catch {
          if (!stop.signal.aborted) setError(true);
        }
      },
      q ? 400 : 0,
    );
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [q]);
  return (
    <>
      <div className="mb-3 flex items-center gap-2 rounded-xl bg-ink-soft px-3">
        <Search className="h-4 w-4 shrink-0 text-ink-muted" />
        <input className="w-full bg-transparent py-2.5 text-base outline-none placeholder:text-ink-muted" placeholder={t("gif.search")} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {error || ids?.length === 0 ? (
        <p className="py-12 text-center text-sm text-ink-muted">{error ? t("sticker.loadError", "Couldn't load stickers") : t("sticker.none", "No stickers found")}</p>
      ) : !ids ? (
        <Loader2 className="mx-auto my-12 h-5 w-5 animate-spin text-ink-muted" />
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {ids.map((id) => (
            <button key={id} onClick={() => onPick(`g:${id}`)} data-testid="giphy-sticker" className="flex aspect-square items-center justify-center rounded-xl p-1 active:bg-white/10">
              <img src={`https://media.giphy.com/media/${id}/100w.webp`} alt="" loading="lazy" className="max-h-full max-w-full" />
            </button>
          ))}
        </div>
      )}
      <p className="mt-2 text-center text-[11px] text-ink-muted">{t("gif.powered")}</p>
    </>
  );
}
