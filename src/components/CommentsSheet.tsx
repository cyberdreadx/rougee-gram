import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";

/**
 * Instagram-style comments sheet for reels: slides up over the video (the top
 * stays visible and keeps playing), drag the handle down or tap above it to
 * close. The content (comment list + composer) is passed in as children.
 */
export default function CommentsSheet({
  onClose,
  title,
  children,
}: {
  onClose: () => void;
  title?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);
  const [dragY, setDragY] = useState(0);
  const drag = useRef<{ y: number } | null>(null);

  // Slide in on mount.
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const close = () => {
    setShown(false);
    window.setTimeout(onClose, 260);
  };

  // Escape closes on desktop.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onDown = (e: React.PointerEvent) => {
    drag.current = { y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    if (drag.current) setDragY(Math.max(0, e.clientY - drag.current.y));
  };
  const onUp = () => {
    if (!drag.current) return;
    drag.current = null;
    if (dragY > 90) close();
    setDragY(0);
  };

  return createPortal(
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true">
      {/* Tap above the sheet to close; the video stays visible. */}
      <div
        className="absolute inset-0 bg-black/30 transition-opacity duration-300"
        style={{ opacity: shown ? 1 : 0 }}
        onClick={close}
      />
      <div
        className="glass kb-lift absolute inset-x-0 mx-auto flex h-[min(72dvh,calc(100dvh-var(--kb)-var(--safe-top)-1rem))] max-w-[620px] flex-col rounded-t-[1.75rem] border-b-0"
        style={{
          transform: `translateY(${shown ? dragY : 100}${shown ? "px" : "%"})`,
          transition: drag.current ? "none" : "transform 320ms cubic-bezier(0.32,0.72,0,1)",
        }}
      >
        <div
          className="flex shrink-0 cursor-grab touch-none items-center justify-center px-4 pb-2 pt-2.5"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <span className="h-1.5 w-10 rounded-full bg-white/30" />
        </div>
        <div className="relative flex shrink-0 items-center justify-center border-b border-white/[0.08] px-4 pb-2.5">
          <h2 className="text-[15px] font-semibold">{title ?? t("post.comments")}</h2>
          <button
            onClick={close}
            className="absolute right-3 top-0 rounded-full p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
            aria-label={t("common.close")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
