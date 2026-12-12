import { Loader2 } from "lucide-react";

/**
 * Black while a screen loads. At start-up BootIntro (mounted at the root)
 * draws the logo + animation over it, matching the native launch screen; the
 * spinner only fades in if a later load is slow.
 */
export default function Splash() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-black">
      <span className="boot-late">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
      </span>
    </div>
  );
}
