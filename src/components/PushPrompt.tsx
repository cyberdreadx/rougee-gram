import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Bell } from "lucide-react";
import { useAuth } from "@/store/auth";
import { welcomePending } from "@/lib/starter";
import { getPushState, pushAsked, pushSupported, startPush } from "@/lib/push";

/**
 * iPhone app only. Registers this device for push when permission is already
 * granted, and once per device asks nicely (before the iOS prompt) whether to
 * turn notifications on, a little while after the intro and Terms are done.
 */
export default function PushPrompt() {
  const { wallet, isExtensionWallet, status } = useAuth();
  const navigate = useNavigate();
  const [show, setShow] = useState(false);
  const ready = status === "ready" && !!wallet && !isExtensionWallet && pushSupported();

  // Silent re-registration (new account, new token) whenever we're signed in.
  useEffect(() => {
    if (!ready || !wallet) return;
    startPush(wallet, navigate).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, wallet?.publicKey]);

  // The one-time soft ask.
  useEffect(() => {
    if (!ready || pushAsked()) return;
    const t = window.setTimeout(async () => {
      const onboarded =
        !welcomePending() &&
        localStorage.getItem("rougee-gram:tutorial-seen") === "1" &&
        !!localStorage.getItem("rougee:terms-accepted");
      if (onboarded && !pushAsked() && (await getPushState()) === "prompt") setShow(true);
    }, 20_000);
    return () => window.clearTimeout(t);
  }, [ready]);

  if (!show || !wallet) return null;
  const close = () => {
    try {
      localStorage.setItem("rougee:push-asked", "1");
    } catch {
      /* ignore */
    }
    setShow(false);
  };

  return createPortal(
    <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/70 p-3 backdrop-blur-sm">
      <div className="glass animate-slide-up w-full max-w-md rounded-4xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rouge-600/20">
          <Bell className="h-7 w-7 text-rouge-400" />
        </div>
        <h2 className="text-xl font-bold">Turn on notifications?</h2>
        <p className="mt-2 text-sm leading-relaxed text-white/75">
          Know when someone likes or comments on your posts, follows you, sends you a message or a
          tip.
        </p>
        <button
          className="btn-primary mt-5 w-full py-3"
          onClick={async () => {
            close();
            await startPush(wallet, navigate, { ask: true }).catch(() => {});
          }}
        >
          Turn on
        </button>
        <button className="mt-2 w-full py-2.5 text-sm font-medium text-ink-muted" onClick={close}>
          Not now
        </button>
      </div>
    </div>,
    document.body,
  );
}
