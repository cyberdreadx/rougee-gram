import { welcomePending } from "@/lib/starter";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { X } from "lucide-react";

/**
 * Tooltip tutorials ("coach marks"). Each tip points at an element tagged with
 * `data-tip="<id>"` and shows once, the first time that element is on screen on
 * the right page. One tip at a time; "Got it" moves on. Settings / About can
 * reset them with resetTips().
 */

interface Tip {
  id: string;
  /** Path the tip belongs to: exact match, or a prefix ending in "/". Omit = any page. */
  route?: string;
  title: string;
  body: string;
  /** No anchor element: show centered (for gestures like swiping). */
  floating?: boolean;
}

const TIPS: Tip[] = [
  {
    id: "home-tabs",
    route: "/",
    title: "Two feeds",
    body: "Following shows people you follow. Discover mixes trending posts from RougeChain and Nostr.",
  },
  {
    id: "stories",
    route: "/",
    title: "Stories",
    body: "Tap a circle to watch. Stories disappear after 24 hours. Tap your own to add one.",
  },
  {
    id: "create",
    title: "Post anything",
    body: "Photos, carousels, text, a 24h story or a reel with music. Posts are signed with your key.",
  },
  {
    id: "post-menu",
    route: "/",
    title: "More options",
    body: "Copy a link, add to your story, or Report and Block. Blocking hides everything from that account.",
  },
  {
    id: "tip",
    route: "/",
    title: "Tip creators",
    body: "Send XRGE straight to the creator's wallet. RouGee takes no cut.",
  },
  {
    id: "activity",
    title: "Activity",
    body: "Likes, comments, follows and @mentions show up here.",
  },
  {
    id: "profile",
    title: "Your profile",
    body: "Your posts, highlights and pinned posts. Settings and your recovery phrase live behind the gear.",
  },
  {
    id: "explore-search",
    route: "/explore",
    title: "Search",
    body: "Find people by @handle, hashtags and places.",
  },
  {
    id: "reels-swipe",
    route: "/reels",
    floating: true,
    title: "Reels",
    body: "Swipe up for the next reel. Tap to pause, double-tap to like.",
  },
];

const SEEN_KEY = "rougee:tips-seen";
const RESET_EVENT = "rougee:tips-reset";

function loadSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || "[]"));
  } catch {
    return new Set();
  }
}
function saveSeen(s: Set<string>) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...s]));
  } catch {
    /* ignore */
  }
}

/** Show every tip again (Settings → About → "Show tips again"). */
export function resetTips() {
  try {
    localStorage.removeItem(SEEN_KEY);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(RESET_EVENT));
}

const routeMatches = (tip: Tip, path: string) =>
  !tip.route || (tip.route.endsWith("/") && tip.route !== "/" ? path.startsWith(tip.route) : path === tip.route);

/** First visible element tagged with this tip id (mobile and desktop navs both carry tags). */
function findAnchor(id: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-tip="${id}"]`)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight) return el;
  }
  return null;
}

/** Wait until the welcome walkthrough and Terms screen are out of the way. */
function blockedByOnboarding(): boolean {
  try {
    return (
      welcomePending() ||
      localStorage.getItem("rougee-gram:tutorial-seen") !== "1" ||
      !localStorage.getItem("rougee:terms-accepted")
    );
  } catch {
    return true;
  }
}

export default function CoachMarks() {
  const { pathname } = useLocation();
  const [seen, setSeen] = useState(loadSeen);
  const [active, setActive] = useState<{ tip: Tip; rect: DOMRect | null } | null>(null);
  // Bumped by a short poll so tips appear once their element renders.
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const onReset = () => setSeen(new Set());
    window.addEventListener(RESET_EVENT, onReset);
    return () => window.removeEventListener(RESET_EVENT, onReset);
  }, []);

  useEffect(() => {
    if (active) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 1200);
    return () => window.clearInterval(id);
  }, [active]);

  // Pick the next unseen tip whose anchor is on screen.
  useEffect(() => {
    if (active || blockedByOnboarding()) return;
    if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return; // don't talk over sheets
    for (const tip of TIPS) {
      if (seen.has(tip.id) || !routeMatches(tip, pathname)) continue;
      if (tip.floating) {
        setActive({ tip, rect: null });
        return;
      }
      const el = findAnchor(tip.id);
      if (el) {
        setActive({ tip, rect: el.getBoundingClientRect() });
        return;
      }
    }
  }, [tick, pathname, seen, active]);

  // A tip for another page shouldn't linger after navigating.
  useEffect(() => {
    setActive((a) => (a && !routeMatches(a.tip, pathname) ? null : a));
  }, [pathname]);

  // Track the anchor as the page scrolls / resizes; drop the tip if it leaves.
  useLayoutEffect(() => {
    if (!active || active.tip.floating) return;
    const update = () => {
      const el = findAnchor(active.tip.id);
      if (!el) return setActive(null);
      setActive((a) => (a ? { ...a, rect: el.getBoundingClientRect() } : a));
    };
    window.addEventListener("scroll", update, { passive: true, capture: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [active?.tip.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dismiss = useCallback(
    (all?: boolean) => {
      if (!active) return;
      const next = new Set(seen);
      if (all) TIPS.forEach((t) => next.add(t.id));
      else next.add(active.tip.id);
      saveSeen(next);
      setSeen(next);
      setActive(null);
    },
    [active, seen],
  );

  if (!active) return null;
  const { tip, rect } = active;
  const remaining = TIPS.filter((t) => !seen.has(t.id)).length - 1;

  // Place the bubble below the anchor when it sits in the top half, else above.
  const W = Math.min(300, window.innerWidth - 24);
  let style: React.CSSProperties;
  let arrow: React.CSSProperties | null = null;
  let below = true;
  if (rect) {
    const cx = rect.left + rect.width / 2;
    const left = Math.max(12, Math.min(window.innerWidth - W - 12, cx - W / 2));
    below = rect.top + rect.height / 2 < window.innerHeight / 2;
    style = below
      ? { top: rect.bottom + 12, left, width: W }
      : { bottom: window.innerHeight - rect.top + 12, left, width: W };
    arrow = { left: Math.max(16, Math.min(W - 16, cx - left)) - 7 };
  } else {
    style = { top: "50%", left: "50%", width: W, transform: "translate(-50%, -50%)" };
  }

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[75]">
      {rect && (
        // Soft ring around the thing being explained.
        <div
          className="absolute rounded-2xl ring-2 ring-rouge-500/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)] transition-all duration-300"
          style={{ top: rect.top - 4, left: rect.left - 4, width: rect.width + 8, height: rect.height + 8 }}
        />
      )}
      <div
        role="status"
        className="glass animate-fade-in pointer-events-auto absolute rounded-2xl p-4 shadow-2xl"
        style={style}
      >
        {arrow && (
          <span
            className="absolute h-3.5 w-3.5 rotate-45 bg-[#2a2a2e]"
            style={{ ...arrow, ...(below ? { top: -7 } : { bottom: -7 }) }}
          />
        )}
        <div className="relative flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-white">{tip.title}</p>
            <p className="mt-1 text-sm leading-snug text-white/80">{tip.body}</p>
          </div>
          <button
            onClick={() => dismiss(true)}
            className="-mr-1 -mt-1 shrink-0 p-1 text-ink-muted hover:text-white"
            aria-label="Turn off tips"
            title="Turn off tips"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="relative mt-3 flex items-center justify-between">
          <span className="text-xs text-ink-muted">{remaining > 0 ? `${remaining} more tips` : "Last tip"}</span>
          <button className="btn-primary px-4 py-1.5 text-sm" onClick={() => dismiss()}>
            Got it
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
