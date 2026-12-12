import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ImagePlus, Type, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  CARD_MAX_CHARS,
  CARD_STYLES,
  CARD_THEMES,
  drawCard,
  loadCardFont,
  styleById,
  themeById,
} from "@/lib/textCard";

export interface CardState {
  /** null = a plain text post (no card). */
  themeId: string | null;
  styleId: string;
  /** Meme maker: your own photo as the background. */
  photo: HTMLImageElement | null;
  photoUrl: string | null;
}

export const NO_CARD: CardState = { themeId: null, styleId: "classic", photo: null, photoUrl: null };

export function cardActive(card: CardState): boolean {
  return !!card.themeId || !!card.photo;
}

/**
 * Facebook-style backgrounds for a text post, plus a meme maker. A swatch row
 * (plain "Aa", the themes, "your photo"); once one is picked, text-style chips
 * and a live preview of exactly the image that will be posted.
 */
export default function TextCardPicker({
  text,
  card,
  onChange,
  disabled,
}: {
  text: string;
  card: CardState;
  onChange: (next: CardState) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const tooLong = text.trim().length > CARD_MAX_CHARS;
  const active = cardActive(card);

  // Repaint the preview whenever anything changes (once the font is ready).
  useEffect(() => {
    if (!active || !canvasRef.current) return;
    let cancelled = false;
    const spec = { text, themeId: card.themeId ?? "black", styleId: card.styleId, photo: card.photo };
    if (canvasRef.current) drawCard(canvasRef.current, spec, 720);
    loadCardFont(styleById(card.styleId)).then(() => {
      if (!cancelled && canvasRef.current) drawCard(canvasRef.current, spec, 720);
    });
    return () => {
      cancelled = true;
    };
  }, [active, text, card.themeId, card.styleId, card.photo]);

  function pickTheme(id: string | null) {
    if (!id) return onChange({ ...NO_CARD });
    const theme = themeById(id);
    onChange({ themeId: id, styleId: theme.style ?? "classic", photo: null, photoUrl: null });
  }

  function pickPhoto(file: File) {
    if (!file.type.startsWith("image/")) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => onChange({ themeId: null, styleId: "meme", photo: img, photoUrl: url });
    img.src = url;
  }

  return (
    <div className="space-y-3">
      {/* background swatches */}
      <div className="hide-scrollbar -mx-1 flex items-center gap-2 overflow-x-auto px-1 py-1">
        <button
          type="button"
          onClick={() => pickTheme(null)}
          disabled={disabled}
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-ink-soft text-white",
            !active && "ring-2 ring-rouge-500 ring-offset-2 ring-offset-ink-card",
          )}
          aria-label={t("card.plain", "Plain text")}
          title={t("card.plain", "Plain text")}
        >
          <Type className="h-4 w-4" />
        </button>
        {CARD_THEMES.map((th) => (
          <button
            key={th.id}
            type="button"
            onClick={() => pickTheme(th.id)}
            disabled={disabled || tooLong}
            className={cn(
              "h-9 w-9 shrink-0 rounded-xl border border-white/15 transition-transform active:scale-90 disabled:opacity-30",
              card.themeId === th.id && !card.photo && "ring-2 ring-rouge-500 ring-offset-2 ring-offset-ink-card",
            )}
            style={{ background: th.swatch }}
            aria-label={th.label}
            title={th.label}
          />
        ))}
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={disabled || tooLong}
          className={cn(
            "flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-white/15 bg-ink-soft px-2.5 text-xs font-semibold text-white disabled:opacity-30",
            card.photo && "ring-2 ring-rouge-500 ring-offset-2 ring-offset-ink-card",
          )}
          title={t("card.memeHint", "Meme maker: your photo with text")}
        >
          <ImagePlus className="h-4 w-4 text-rouge-400" />
          {t("card.meme", "Meme")}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) pickPhoto(f);
            e.target.value = "";
          }}
        />
      </div>

      {tooLong && (
        <p className="text-xs text-ink-muted">
          {t("card.tooLong", "Backgrounds fit up to {{n}} characters.", { n: CARD_MAX_CHARS })}
        </p>
      )}

      {active && (
        <>
          {/* text styles */}
          <div className="hide-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1">
            {CARD_STYLES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onChange({ ...card, styleId: s.id })}
                disabled={disabled}
                className={cn(
                  "shrink-0 rounded-full px-3 py-1.5 text-[13px] transition-colors",
                  card.styleId === s.id ? "bg-white text-black" : "bg-ink-soft text-white/80 hover:bg-white/10",
                )}
                style={{ fontFamily: s.family, fontWeight: s.weight }}
              >
                {s.label}
              </button>
            ))}
          </div>

          {/* live preview = the image that gets posted */}
          <div className="relative overflow-hidden rounded-2xl bg-black">
            <canvas ref={canvasRef} className="block h-auto w-full" />
            {!text.trim() && (
              <span className="pointer-events-none absolute inset-x-0 bottom-3 text-center text-xs text-white/70">
                {t("card.typeAbove", "Type above — it appears here")}
              </span>
            )}
            {card.photo && (
              <button
                type="button"
                onClick={() => pickTheme(null)}
                className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5 text-white backdrop-blur"
                aria-label={t("card.removePhoto", "Remove photo")}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          {styleById(card.styleId).stroke && (
            <p className="text-xs text-ink-muted">
              {t("card.memeLines", "Meme style: the first line goes on top, the rest at the bottom.")}
            </p>
          )}
        </>
      )}
    </div>
  );
}
