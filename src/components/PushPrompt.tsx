import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Bell } from "lucide-react";
import { useAuth } from "@/store/auth";
import { welcomePending } from "@/lib/starter";
import { ALERTS_EVENT, syncAlerts } from "@/lib/alerts";
import { useBskySession } from "@/lib/bsky";
import { getPushState, pushAsked, pushSupported, startPush } from "@/lib/push";

/**
 * Phone apps only. Registers this device for push when permission is already
 * granted, and once per device asks nicely (before the system prompt) whether to
 * turn notifications on, a little while after the intro and Terms are done.
 */
export default function PushPrompt() {
  const { wallet, isExtensionWallet, status, address } = useAuth();
  const navigate = useNavigate();
  const [show, setShow] = useState(false);
  const ready = status === "ready" && !!wallet && !isExtensionWallet && pushSupported();

  // Silent re-registration (new account, new token) whenever we're signed in.
  useEffect(() => {
    if (!ready || !wallet) return;
    startPush(wallet, navigate).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, wallet?.publicKey]);

  // Bluesky and Nostr alerts, once this phone has its token (see lib/alerts).
  const did = useBskySession(address)?.did ?? "";
  useEffect(() => {
    if (!ready || !address) return;
    const sync = () => void syncAlerts(address, did);
    // The Bluesky account and block list load a few seconds after opening.
    const t = window.setTimeout(sync, 8000);
    window.addEventListener(ALERTS_EVENT, sync);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener(ALERTS_EVENT, sync);
    };
  }, [ready, address, did]);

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
          tip, on RouGee, Bluesky and Nostr.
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
