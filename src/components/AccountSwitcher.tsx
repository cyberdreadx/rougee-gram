import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Plus, X } from "lucide-react";
import { useAuth } from "@/store/auth";
import { useProfile } from "@/hooks/useProfile";
import { useUsername } from "@/hooks/useUsername";
import { displayName } from "@/lib/profile";
import { shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  MAX_ACCOUNTS,
  closeAccountSwitcher,
  restartOnAccount,
  useAccountSwitcherOpen,
} from "@/lib/accountSwitcher";
import {
  BiometricResetError,
  biometricEnabled,
  biometricInfo,
  biometricPassword,
  type BiometricInfo,
} from "@/lib/biometric";
import type { StoredWalletMeta } from "@/lib/keystore";
import Avatar from "./Avatar";
import Modal from "./Modal";
import { useToast } from "./Toast";
import Onboarding from "@/pages/Onboarding";

/** Mounted once in the layout; shows when openAccountSwitcher() is called. */
export default function AccountSwitcherHost() {
  const open = useAccountSwitcherOpen();
  const [adding, setAdding] = useState(false);
  if (adding) return <AddAccount onClose={() => setAdding(false)} />;
  if (!open) return null;
  return (
    <AccountSwitcher
      onAdd={() => {
        closeAccountSwitcher();
        setAdding(true);
      }}
    />
  );
}

function AccountSwitcher({ onAdd }: { onAdd: () => void }) {
  const { wallets, address, unlock } = useAuth();
  const { toast } = useToast();
  const [bio, setBio] = useState<BiometricInfo | null>(null);
  const [switching, setSwitching] = useState("");
  const [askPw, setAskPw] = useState<StoredWalletMeta | null>(null);
  const [pw, setPw] = useState("");

  useEffect(() => {
    biometricInfo().then(setBio);
  }, []);

  // Current account first, then the rest in the order they were added.
  const list = [...wallets].sort((a, b) =>
    a.address === address ? -1 : b.address === address ? 1 : a.createdAt - b.createdAt,
  );
  const full = wallets.length >= MAX_ACCOUNTS;

  async function enter(w: StoredWalletMeta, password: string) {
    await unlock(w.address, password);
    restartOnAccount();
  }

  async function choose(w: StoredWalletMeta) {
    if (w.address === address) return closeAccountSwitcher();
    if (switching) return;
    if (bio?.available && biometricEnabled(w.address)) {
      setSwitching(w.address);
      try {
        const saved = await biometricPassword(w.address, "Switch RouGee account");
        if (saved) return await enter(w, saved);
      } catch (e) {
        if (e instanceof BiometricResetError) toast(e.message, "error");
      }
      setSwitching("");
    }
    setPw("");
    setAskPw(w);
  }

  async function submitPw() {
    if (!askPw || !pw || switching) return;
    setSwitching(askPw.address);
    try {
      await enter(askPw, pw);
    } catch {
      toast("That password isn't right.", "error");
      setSwitching("");
    }
  }

  if (askPw) {
    return (
      <Modal onClose={switching ? () => {} : () => setAskPw(null)} title="Switch account">
        <div className="mb-3 flex items-center gap-3">
          <AccountAvatar w={askPw} size={44} />
          <AccountName w={askPw} />
        </div>
        <input
          className="input"
          type="password"
          placeholder="Password for this account"
          value={pw}
          onChange={(e) => setPw(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submitPw()}
          autoFocus
          disabled={!!switching}
        />
        <button className="btn-primary mt-3 w-full py-3" onClick={submitPw} disabled={!pw || !!switching}>
          {switching ? <Loader2 className="h-4 w-4 animate-spin" /> : "Switch"}
        </button>
        {bio?.available && !biometricEnabled(askPw.address) && (
          <p className="mt-2 text-center text-[11px] text-ink-muted">
            Tip: turn on {bio.label} in that account's Settings › Security to switch with one tap.
          </p>
        )}
      </Modal>
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-end justify-center" data-testid="account-switcher">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={closeAccountSwitcher} />
      <div className="relative w-full max-w-md rounded-t-3xl border-t border-white/10 bg-ink-card px-4 pb-[max(env(safe-area-inset-bottom),16px)] pt-2 shadow-2xl">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold">Switch account</h2>
          <button onClick={closeAccountSwitcher} aria-label="Close" className="text-ink-muted hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        <ul className="-mx-2">
          {list.map((w) => {
            const current = w.address === address;
            return (
              <li key={w.address}>
                <button
                  onClick={() => choose(w)}
                  disabled={!!switching}
                  className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-white/5 disabled:opacity-70"
                >
                  <AccountAvatar w={w} size={48} />
                  <AccountName w={w} />
                  <span className="ml-auto shrink-0">
                    {switching === w.address ? (
                      <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
                    ) : current ? (
                      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-rouge-600">
                        <Check className="h-4 w-4 text-white" />
                      </span>
                    ) : (
                      <span className="block h-6 w-6 rounded-full border-2 border-ink-border" />
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <button
          onClick={onAdd}
          disabled={full || !!switching}
          className="-mx-2 mt-1 flex w-[calc(100%+1rem)] items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-white/5 disabled:opacity-50"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-ink-border">
            <Plus className="h-5 w-5" />
          </span>
          <span>
            <span className="block text-sm font-semibold">Add account</span>
            <span className="block text-xs text-ink-muted">
              {full
                ? `Up to ${MAX_ACCOUNTS} accounts. Remove one in Settings to add another.`
                : "Create a new one or log in with a recovery phrase"}
            </span>
          </span>
        </button>
      </div>
    </div>,
    document.body,
  );
}

function AccountAvatar({ w, size }: { w: StoredWalletMeta; size: number }) {
  const { data: p } = useProfile(w.publicKey);
  return <Avatar refUri={p?.avatarRef} seed={w.address} name={p?.name} size={size} />;
}

function AccountName({ w }: { w: StoredWalletMeta }) {
  const { data: p } = useProfile(w.publicKey);
  const { data: username } = useUsername(w.publicKey);
  return (
    <span className="min-w-0">
      <span className="block truncate text-sm font-semibold">{p ? displayName(p) : shortAddress(w.address)}</span>
      <span className="block truncate text-xs text-ink-muted">
        {username ? `@${username}` : shortAddress(w.address)}
      </span>
    </span>
  );
}

/**
 * The normal sign-up / log-in flow, over the app. When it finishes it has
 * signed in to the new account, and we restart on it.
 */
function AddAccount({ onClose }: { onClose: () => void }) {
  const { address } = useAuth();
  const start = useRef(address);
  // Normally `onDone` restarts us; this is a backstop if the flow signs in
  // another way. (Re-importing the account you're on keeps the same address,
  // which is why we don't rely on the address alone.)
  useEffect(() => {
    if (address && address !== start.current) restartOnAccount();
  }, [address]);
  return createPortal(
    <div className={cn("fixed inset-0 z-[130] overflow-y-auto bg-ink")} data-testid="add-account">
      <button
        onClick={onClose}
        aria-label="Cancel"
        className="fixed right-4 top-[max(env(safe-area-inset-top),12px)] z-10 rounded-full bg-black/50 p-2 text-white backdrop-blur"
      >
        <X className="h-5 w-5" />
      </button>
      <Onboarding adding onDone={restartOnAccount} />
    </div>,
    document.body,
  );
}
