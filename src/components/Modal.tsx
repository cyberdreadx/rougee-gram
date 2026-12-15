import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface Props {
  onClose: () => void;
  title?: string;
  children: ReactNode;
  maxWidth?: string;
  hideClose?: boolean;
  /** Stacking class, for modals opened on top of sheets (default z-50). */
  layer?: string;
}

export default function Modal({
  onClose,
  title,
  children,
  maxWidth = "max-w-md",
  hideClose,
  layer = "z-50",
}: Props) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  // Phones: drag the grabber or title down to dismiss the sheet.
  const [dragY, setDragY] = useState(0);
  const drag = useRef<number | null>(null);
  const dragHandlers = {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse" || (e.target as Element).closest("button, a, input")) return;
      drag.current = e.clientY;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* capture is a nicety; the drag still works inside the strip */
      }
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (drag.current !== null) setDragY(Math.max(0, e.clientY - drag.current));
    },
    onPointerUp: () => {
      if (drag.current === null) return;
      drag.current = null;
      if (dragY > 100) onClose();
      setDragY(0);
    },
    onPointerCancel: () => {
      drag.current = null;
      setDragY(0);
    },
  };

  // Portal to <body> so a Modal opened from inside another modal/overlay (whose
  // backdrop-blur/transform would otherwise trap `position: fixed`) still covers
  // the full viewport instead of being confined to the parent's box.
  return createPortal(
    <div
      className={cn(
        "fixed inset-x-0 top-0 bottom-[var(--kb)] flex items-end justify-center transition-[bottom] duration-200 sm:items-center",
        layer,
      )}
    >
      <div
        className="absolute inset-0 bg-black/50 backdrop-blur-sm animate-fade-in"
        onClick={onClose}
      />
      <div
        className={cn(
          // iOS 26 sheet: floats inset from the screen edges with big concentric
          // corners and a grabber.
          "glass relative z-10 mx-2 mb-[max(env(safe-area-inset-bottom),0.5rem)] kb-fit w-[calc(100%-1rem)] animate-slide-up overflow-y-auto overscroll-contain rounded-4xl px-5 pb-5 pt-2 sm:mb-0 sm:max-h-[85vh] sm:w-full sm:animate-scale-in sm:pt-5",
          maxWidth,
        )}
        data-testid="modal-sheet"
        style={
          dragY
            ? { transform: `translate3d(0,${dragY}px,0)`, transition: "none", animation: "none" }
            : { transition: "transform 200ms ease" }
        }
      >
        <div className="-mx-5 -mt-2 touch-none px-5 pb-2 pt-2 sm:hidden" data-testid="modal-grabber" {...dragHandlers}>
          <div className="mx-auto h-1.5 w-10 rounded-full bg-white/25" aria-hidden />
        </div>
        {(title || !hideClose) && (
          <div className="relative mb-4 flex min-h-10 touch-none items-center justify-center sm:touch-auto" {...dragHandlers}>
            <h2 className="px-12 text-center text-[17px] font-semibold">{title}</h2>
            {!hideClose && (
              <button
                onClick={onClose}
                className="liquid-btn absolute right-0 top-0 h-9 w-9 text-white/80"
                aria-label={t("common.close")}
              >
                <X className="h-[18px] w-[18px]" strokeWidth={2.5} />
              </button>
            )}
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}
