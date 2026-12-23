import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  Camera,
  PlusSquare,
  Compass,
  Heart,
  KeyRound,
  ShieldCheck,
  ArrowRight,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router-dom";
import Logo from "./Logo";
import { hasAcceptedTerms, TERMS_EVENT } from "@/lib/moderation";
import { WELCOME_EVENT } from "@/lib/starter";
import { cn } from "@/lib/utils";

const SEEN_KEY = "rougee-gram:tutorial-seen";
const REPLAY_EVENT = "rougee:tutorial-replay";

/** Show the walkthrough again (Settings / About → "Replay the intro"). */
export function replayTutorial() {
  try {
    localStorage.removeItem(SEEN_KEY);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(REPLAY_EVENT));
}

interface Slide {
  icon: LucideIcon;
  /** i18n key suffix — titles/bodies are `tutorial.s{n}t` / `tutorial.s{n}b`. */
  n: number;
  /** A caution slide (the decentralization disclaimer) — styled amber. */
  warn?: boolean;
}

const SLIDES: Slide[] = [
  { icon: Camera, n: 1 },
  { icon: PlusSquare, n: 2 },
  { icon: Compass, n: 3 },
  { icon: Heart, n: 4 },
  { icon: KeyRound, n: 5 },
  { icon: ShieldCheck, n: 6 },
];

/**
 * First-run walkthrough. Shows once per browser (localStorage flag), overlaying
 * the app after the user reaches the signed-in state. Skippable.
 */
export default function Tutorial() {
  const { t } = useTranslation();
  const [seen, setSeen] = useState(() => {
    try {
      return localStorage.getItem(SEEN_KEY) === "1";
    } catch {
      return true;
    }
  });
  const [i, setI] = useState(0);

  // The Terms screen comes first; start once it's accepted.
  const [termsOk, setTermsOk] = useState(hasAcceptedTerms);
  useEffect(() => {
    const on = () => setTermsOk(true);
    window.addEventListener(TERMS_EVENT, on);
    return () => window.removeEventListener(TERMS_EVENT, on);
  }, []);

  useEffect(() => {
    const onReplay = () => {
      setI(0);
      setSeen(false);
    };
    window.addEventListener(REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(REPLAY_EVENT, onReplay);
  }, []);

  if (seen || !termsOk) return null;

  function finish() {
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* ignore */
    }
    setSeen(true);
    window.dispatchEvent(new Event(WELCOME_EVENT)); // the welcome steps come next
  }

  const slide = SLIDES[i];
  const last = i === SLIDES.length - 1;
  const Icon = slide.icon;

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center">
      <div className="glass animate-slide-up w-full max-w-md rounded-t-3xl p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:animate-scale-in sm:rounded-3xl sm:pb-6">
        <div className="mb-6 flex items-center justify-between">
          <Logo size={28} withWordmark />
          {!last && (
            <button
              onClick={() => setI(SLIDES.length - 1)}
              className="text-sm font-medium text-ink-muted hover:text-white"
            >
              {t("tutorial.skip")}
            </button>
          )}
        </div>

        <div
          key={i}
          className="animate-fade-in flex flex-col items-center gap-4 px-2 py-4 text-center"
        >
          <span
            className={cn(
              "flex h-20 w-20 items-center justify-center rounded-2xl",
              slide.warn ? "bg-amber-500/15 text-amber-400" : "bg-rouge-600/15 text-rouge-400",
            )}
          >
            <Icon className="h-10 w-10" />
          </span>
          <h2 className="text-xl font-bold">{t(`tutorial.s${slide.n}t`)}</h2>
          <p className="max-w-xs text-sm leading-relaxed text-ink-muted">{t(`tutorial.s${slide.n}b`)}</p>
          {last && (
            <Link to="/about" onClick={finish} className="text-sm font-medium text-rouge-400 hover:underline">
              {t("tutorial.learnMore")}
            </Link>
          )}
        </div>

        {/* dots */}
        <div className="my-6 flex items-center justify-center gap-1.5">
          {SLIDES.map((_, idx) => (
            <button
              key={idx}
              onClick={() => setI(idx)}
              aria-label={t("tutorial.slide", { n: idx + 1 })}
              className={cn(
                "h-1.5 rounded-full transition-all",
                idx === i ? "w-5 bg-rouge-500" : "w-1.5 bg-white/20 hover:bg-white/40",
              )}
            />
          ))}
        </div>

        <button
          className="btn-primary w-full py-3"
          onClick={() => (last ? finish() : setI((n) => n + 1))}
        >
          {last ? (
            t("tutorial.iUnderstand")
          ) : (
            <>
              {t("tutorial.next")} <ArrowRight className="h-4 w-4" />
            </>
          )}
        </button>
      </div>
    </div>,
    document.body,
  );
}
