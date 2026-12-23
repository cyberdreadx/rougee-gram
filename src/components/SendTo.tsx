import { lazy, Suspense } from "react";
import { Send } from "lucide-react";
import { useAuth } from "@/store/auth";
import { useDmCapable } from "@/hooks/useMessenger";
import { useDmsEnabled } from "@/hooks/useDmsEnabled";
import { shareLink } from "@/lib/internalLinks";
import { closeSendTo, openSendTo, useSendRequest } from "@/lib/sendTo";

const SendToSheet = lazy(() => import("./SendToSheet"));

function useCanSend(): boolean {
  const { wallet } = useAuth();
  const capable = useDmCapable();
  const enabled = useDmsEnabled();
  return !!wallet && capable && enabled;
}

/** "Send in a message" row for a post's ••• menu. `route` is its in-app path. */
export function SendToItem({ route, onClose }: { route: string; onClose: () => void }) {
  if (!useCanSend()) return null;
  return (
    <button
      className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
      onClick={() => {
        onClose();
        openSendTo({ url: shareLink(route) });
      }}
    >
      <Send className="h-4 w-4 text-rouge-400" /> Send in a message
    </button>
  );
}

/** Paper plane for a reel's button column. */
export function SendToButton({ route }: { route: string }) {
  if (!useCanSend()) return null;
  return (
    <button onClick={() => openSendTo({ url: shareLink(route) })} aria-label="Send in a message">
      <Send className="h-7 w-7 drop-shadow" />
    </button>
  );
}

/** Mounted once (Layout). */
export default function SendToHost() {
  const req = useSendRequest();
  if (!req) return null;
  return (
    <Suspense fallback={null}>
      <SendToSheet url={req.url} onClose={closeSendTo} />
    </Suspense>
  );
}
