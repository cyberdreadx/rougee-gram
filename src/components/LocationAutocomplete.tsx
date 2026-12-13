import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MapPin, X } from "lucide-react";
import { searchPlaces, type PlaceSuggestion } from "@/lib/photon";

/**
 * Location field with type-ahead suggestions from Photon (OSM). Free-typing is
 * still allowed — the stored value is just the text, so a picked suggestion and
 * a hand-typed place both work. Debounced + abortable so it doesn't spam.
 */
export default function LocationAutocomplete({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const justPicked = useRef(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Open the list upward when the space under the field (above the on-screen
  // keyboard) is too small — otherwise the suggestions sit behind the iOS
  // keyboard and can't be tapped.
  const [dropUp, setDropUp] = useState(false);
  const [maxH, setMaxH] = useState(224);

  useEffect(() => {
    if (justPicked.current) {
      justPicked.current = false;
      return;
    }
    if (value.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    // Not typing (blurred): keep whatever list is showing so it stays tappable.
    if (!focused) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      const r = await searchPlaces(value, ctrl.signal);
      setSuggestions(r);
      setOpen(r.length > 0);
    }, 300);
    return () => {
      ctrl.abort();
      clearTimeout(t);
    };
  }, [value, focused]);

  const showList = open && suggestions.length > 0;

  useLayoutEffect(() => {
    if (!showList) return;
    const place = () => {
      const el = wrapRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const kb =
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--kb")) || 0;
      const vv = window.visualViewport;
      const bottomEdge = Math.min(
        window.innerHeight - kb,
        vv ? vv.offsetTop + vv.height : window.innerHeight,
      );
      const topEdge = (vv ? vv.offsetTop : 0) + 56; // keep clear of the top bar
      const below = bottomEdge - r.bottom - 8;
      const above = r.top - topEdge - 8;
      const up = below < 160 && above > below;
      setDropUp(up);
      setMaxH(Math.max(96, Math.min(224, up ? above : below)));
    };
    place();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", place);
    vv?.addEventListener("scroll", place);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      vv?.removeEventListener("resize", place);
      vv?.removeEventListener("scroll", place);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [showList]);

  // Close on a tap outside the field + list (not on input blur — on iOS a blur
  // happens when the keyboard is dismissed or the page scrolls, and closing
  // then made the suggestions vanish before they could be tapped).
  useEffect(() => {
    if (!showList) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [showList]);

  function pick(label: string) {
    justPicked.current = true;
    onChange(label);
    setOpen(false);
    setSuggestions([]);
  }

  return (
    <div ref={wrapRef} className="relative">
      <div className="flex items-center gap-2 rounded-lg bg-ink-soft px-3">
        <MapPin className="h-4 w-4 shrink-0 text-ink-muted" />
        <input
          className="w-full bg-transparent py-2.5 text-sm outline-none placeholder:text-ink-muted"
          placeholder={t("location.add")}
          value={value}
          maxLength={80}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
        {value && !disabled && (
          <button
            type="button"
            onClick={() => {
              onChange("");
              setSuggestions([]);
            }}
            className="shrink-0 text-ink-muted hover:text-white"
            aria-label={t("location.clear")}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {showList && (
        <ul
          className={`glass absolute z-30 w-full overflow-y-auto overscroll-contain rounded-lg ${
            dropUp ? "bottom-full mb-1" : "top-full mt-1"
          }`}
          style={{ maxHeight: maxH }}
        >
          {suggestions.map((s) => (
            <li key={s.label}>
              <button
                type="button"
                // Keep focus in the input (no keyboard flicker); pick on click so
                // a scroll gesture over the list doesn't select by accident.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(s.label)}
                className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
              >
                <MapPin className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                <span className="truncate">{s.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
