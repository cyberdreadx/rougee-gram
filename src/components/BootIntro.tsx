import { useEffect, useState } from "react";
import { useAuth } from "@/store/auth";
import { isNative } from "@/lib/native";

type Phase = "in" | "out" | "done";

const standalone =
  typeof window !== "undefined" &&
  (window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true);
const reduced =
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
// The full intro plays in the app (native / home-screen). In a browser tab it
// only covers loading and fades straight out, so the web stays instant.
const FULL = (isNative || standalone) && !reduced;
const MIN_MS = FULL ? 1250 : 0;

/**
 * Start-up animation. Picks up exactly where the native launch screen leaves
 * off — same logo, same size, same spot on black — then the logo lights up in
 * neon, the wordmark sweeps in under a VHS tracking line, and the app fades in
 * behind it as the logo lifts away.
 */
export default function BootIntro() {
  const { status } = useAuth();
  const [phase, setPhase] = useState<Phase>("in");
  const [minDone, setMinDone] = useState(MIN_MS === 0);

  useEffect(() => {
    if (MIN_MS === 0) return;
    const id = window.setTimeout(() => setMinDone(true), MIN_MS);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (phase === "in" && status !== "loading" && minDone) setPhase("out");
  }, [phase, status, minDone]);

  useEffect(() => {
    if (phase !== "out") return;
    const id = window.setTimeout(() => setPhase("done"), FULL ? 560 : 240);
    return () => window.clearTimeout(id);
  }, [phase]);

  if (phase === "done") return null;

  // Native splash: the icon spans ~18.6% of the longer screen side.
  const size = Math.round(0.186 * Math.max(window.innerWidth, window.innerHeight));
  const out = phase === "out";

  return (
    <div
      aria-hidden
      className="boot-intro pointer-events-none fixed inset-0 z-[200] flex items-center justify-center bg-black"
      style={{
        opacity: out ? 0 : 1,
        transition: `opacity ${FULL ? 480 : 200}ms ease ${FULL ? 60 : 0}ms`,
      }}
    >
      <div
        className="relative flex flex-col items-center"
        style={{
          transform: out && FULL ? "scale(1.18)" : "scale(1)",
          filter: out && FULL ? "blur(6px)" : "none",
          transition: "transform 520ms cubic-bezier(0.32,0.72,0,1), filter 520ms ease",
        }}
      >
        <img
          src="/logo.png"
          alt=""
          width={size}
          height={size}
          draggable={false}
          className={FULL ? "boot-logo rounded-[23%]" : "rounded-[23%]"}
          style={{ width: size, height: size }}
        />
        {FULL && (
          <div className="absolute top-full mt-6 flex font-mono text-xl font-semibold uppercase tracking-[0.35em] text-white">
            {"ROUGEE".split("").map((ch, i) => (
              <span
                key={i}
                className={i >= 3 ? "boot-letter brand-text" : "boot-letter"}
                style={{ animationDelay: `${380 + i * 70}ms` }}
              >
                {ch}
              </span>
            ))}
          </div>
        )}
      </div>
      {FULL && (
        <>
          <div className="boot-scanlines absolute inset-0" />
          <div className="boot-tracking absolute inset-x-0 h-16" />
        </>
      )}
    </div>
  );
}
