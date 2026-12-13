import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronLeft } from "lucide-react";
import { clearReelViewer, useReelViewer, type ReelOpen } from "@/lib/reelViewer";

const loadFeed = () => import("./ReelViewerFeed");
const ReelViewerFeed = lazy(loadFeed);
// Fetch the viewer's code while idle so the first tap opens instantly.
if (typeof window !== "undefined") {
  const idle = (window as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback;
  if (idle) idle(() => void loadFeed());
  else window.setTimeout(() => void loadFeed(), 3000);
}

type Phase = "from" | "open" | "closing";

/**
 * Full-screen reel viewer opened by tapping a feed video. The tapped video
 * grows out of its spot in the feed into full screen (uniform scale + crop, so
 * it never stretches), then you can swipe on through more reels. Back (the
 * button, the browser/Android back, or the iOS edge swipe) shrinks it back
 * into the feed.
 */
export default function ReelViewerHost() {
  const open = useReelViewer();
  if (!open) return null;
  return <Viewer key={open.item.type === "rouge" ? open.item.post.id : open.item.reel.id} open={open} />;
}

function Viewer({ open }: { open: ReelOpen }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [phase, setPhase] = useState<Phase>("from");
  const [active, setActive] = useState(0);
  // The tapped frame covers the layer until the viewer's video is playing.
  const [snapGone, setSnapGone] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setSnapGone(true), 2500);
    return () => window.clearTimeout(id);
  }, []);
  const pushed = useRef(false);
  const closing = useRef(false);

  // A history entry for the viewer, so Back closes it instead of leaving.
  useEffect(() => {
    navigate(location.pathname + location.search, {
      state: { ...(location.state as object | null), reelViewer: true },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Grow once there's something to show: the snapshot right away, else the
  // viewer's own video once it plays (it sits exactly over the feed video,
  // invisible, until then), or after a short wait at most.
  const [playing, setPlaying] = useState(false);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setWaited(true), 700);
    return () => window.clearTimeout(id);
  }, []);
  const canGrow = !!open.snapshot || playing || waited;
  useLayoutEffect(() => {
    if (!canGrow || phase !== "from") return;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setPhase("open")));
    return () => cancelAnimationFrame(id);
  }, [canGrow, phase]);

  // Lock the page behind.
  useEffect(() => {
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      html.style.overflow = prev;
    };
  }, []);

  const finishClose = () => {
    if (closing.current) return;
    closing.current = true;
    setPhase("closing");
    window.setTimeout(clearReelViewer, 340);
  };

  // Back navigation (any kind) removed our history entry → close.
  const inViewer = !!(location.state as { reelViewer?: boolean } | null)?.reelViewer;
  useEffect(() => {
    if (inViewer) pushed.current = true;
    else if (pushed.current) finishClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inViewer]);

  // Uniform scale + centre crop that maps the full-screen layer onto the
  // tapped video's rect (clip-path is applied before the transform).
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const r = open.rect;
  const s = Math.max(0.05, r.width / vw);
  const band = Math.min(vh, r.height / s);
  const inset = Math.max(0, (vh - band) / 2);
  const tx = r.left + r.width / 2 - vw / 2;
  const ty = r.top + r.height / 2 - vh / 2;
  const radius = 16 / s;
  // Back to the feed spot only if we're still on the first reel.
  const toSpot = phase === "from" || (phase === "closing" && active === 0);

  const layerStyle: React.CSSProperties = toSpot
    ? {
        transform: `translate(${tx}px, ${ty}px) scale(${s})`,
        clipPath: `inset(${inset}px 0px ${inset}px 0px round ${radius}px)`,
      }
    : phase === "closing"
      ? { transform: "scale(0.94)", opacity: 0, clipPath: "inset(0px 0px 0px 0px round 24px)" }
      : { transform: "none", clipPath: "inset(0px 0px 0px 0px round 0px)" };

  return (
    // Badges sit below the back button; the scrubber clears the home indicator.
    <div className="fixed inset-0 z-[60] [--reel-bottom:var(--safe-bottom)] [--reel-top:calc(var(--safe-top)+3rem)]">
      <div
        className="absolute inset-0 bg-black transition-opacity duration-300"
        style={{ opacity: phase === "open" ? 1 : 0 }}
      />
      <div
        className="absolute inset-0 origin-center bg-black will-change-transform"
        style={{
          ...layerStyle,
        ...(phase === "from" && !open.snapshot ? { opacity: playing ? 1 : 0 } : null),
          transition:
            phase === "from"
              ? "none"
              : "transform 360ms cubic-bezier(0.32,0.72,0,1), clip-path 360ms cubic-bezier(0.32,0.72,0,1), opacity 300ms ease",
        }}
      >
        <div className="absolute inset-0" onPlayingCapture={() => setPlaying(true)}>
          <Suspense fallback={null}>
            <ReelViewerFeed open={open} active={active} onActive={setActive} />
          </Suspense>
        </div>
        {open.snapshot && (
          <img
            src={open.snapshot}
            alt=""
            className="pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-200"
            style={{ opacity: playing || snapGone || active !== 0 ? 0 : 1 }}
          />
        )}
        <button
          onClick={() => navigate(-1)}
          className="liquid-btn absolute left-3 top-[max(env(safe-area-inset-top),0.75rem)] z-20"
          style={{ opacity: phase === "open" ? 1 : 0, transition: "opacity 200ms" }}
          aria-label={t("common.close")}
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
