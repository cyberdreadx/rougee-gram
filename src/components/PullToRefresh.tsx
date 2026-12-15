import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, ArrowDown } from "lucide-react";
import { showNewPosts } from "@/lib/newPosts";
import { cn } from "@/lib/utils";

const TRIGGER = 72;
const MAX = 120;
/** Reads that cost a wallet approval for provider wallets: never auto-refetched. */
const SKIP = new Set(["conversations", "messages", "kem"]);

/**
 * Pull down at the top of a page to refresh it: the feeds and everything
 * else on screen reload, and on Home the waiting new posts are shown.
 * Listens for touches inside the page content only (not sheets or viewers),
 * and stays out of chats and the Reels tab, which scroll differently.
 */
export default function PullToRefresh() {
  const client = useQueryClient();
  const { pathname } = useLocation();
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const live = useRef({ pathname, busy });
  live.current = { pathname, busy };
  const pullRef = useRef(0);

  useEffect(() => {
    let sy = 0;
    let sx = 0;
    let mode: "idle" | "pending" | "pull" | "ignore" = "idle";
    const off = () => {
      const p = live.current.pathname;
      return p === "/reels" || p.startsWith("/messages/");
    };
    const set = (v: number) => {
      pullRef.current = v;
      setPull(v);
    };
    const start = (e: TouchEvent) => {
      mode = "ignore";
      const t = e.target as Element | null;
      if (e.touches.length !== 1 || live.current.busy || off()) return;
      if (!t?.closest?.("main") || t.closest(".touch-none, [data-no-swipe]")) return;
      if (window.scrollY > 0) return;
      // Inside a scroller that isn't at its top (a list in the page): leave it.
      for (let el: Element | null = t; el && el.tagName !== "MAIN"; el = el.parentElement)
        if (el.scrollTop > 0) return;
      sy = e.touches[0].clientY;
      sx = e.touches[0].clientX;
      mode = "pending";
    };
    const move = (e: TouchEvent) => {
      if (mode !== "pending" && mode !== "pull") return;
      const dy = e.touches[0].clientY - sy;
      const dx = e.touches[0].clientX - sx;
      if (mode === "pending") {
        if (dy < -6 || Math.abs(dx) > Math.abs(dy) + 6) return void (mode = "ignore");
        if (dy > 12 && window.scrollY <= 0) mode = "pull";
        else return;
      }
      if (e.cancelable) e.preventDefault();
      // Rubber band: the further you pull, the less it moves.
      set(Math.min(MAX, Math.max(0, dy) * 0.5));
    };
    const end = () => {
      const was = mode;
      mode = "idle";
      if (was !== "pull") return;
      if (pullRef.current >= TRIGGER) void refresh();
      else set(0);
    };
    const refresh = async () => {
      setBusy(true);
      set(TRIGGER);
      try {
        if (live.current.pathname === "/") showNewPosts();
        await Promise.race([
          client.refetchQueries({ type: "active", predicate: (q) => !SKIP.has(String(q.queryKey[0])) }),
          new Promise((r) => setTimeout(r, 6000)),
        ]);
      } catch {
        /* a failed refetch keeps the old data */
      } finally {
        // Keep the spinner visible briefly so the pull feels acknowledged.
        setTimeout(() => {
          setBusy(false);
          set(0);
        }, 350);
      }
    };
    document.addEventListener("touchstart", start, { passive: true });
    document.addEventListener("touchmove", move, { passive: false });
    document.addEventListener("touchend", end);
    document.addEventListener("touchcancel", end);
    return () => {
      document.removeEventListener("touchstart", start);
      document.removeEventListener("touchmove", move);
      document.removeEventListener("touchend", end);
      document.removeEventListener("touchcancel", end);
    };
  }, [client]);

  if (pull <= 0 && !busy) return null;
  const armed = pull >= TRIGGER;
  return (
    <div
      data-testid="pull-refresh"
      data-armed={armed ? "1" : "0"}
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--safe-top)+0.5rem)] z-[45] flex justify-center"
      style={{ transform: `translate3d(0,${pull - 20}px,0)`, opacity: Math.min(1, pull / 40) }}
    >
      <span
        className={cn(
          "flex h-9 w-9 items-center justify-center rounded-full border bg-black/80 text-white shadow-lg backdrop-blur",
          armed || busy ? "border-rouge-400" : "border-white/15",
        )}
      >
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin text-rouge-300" />
        ) : (
          <ArrowDown
            className={cn("h-4 w-4 transition-transform duration-200", armed && "rotate-180 text-rouge-300")}
          />
        )}
      </span>
    </div>
  );
}
