import { useState } from "react";
import { Check, Loader2, Trash2, X, Minus } from "lucide-react";
import Modal from "./Modal";
import { useAuth } from "@/store/auth";
import { deleteAccount, wipeLocalData, DELETE_STEPS, type DeleteStep } from "@/lib/deleteAccount";
import { exportLocalNsec, getSigner } from "@/lib/nostrAuth";
import { SUPPORT_EMAIL } from "@/pages/Legal";

const CONFIRM_WORD = "DELETE";

/** Settings → Delete account (App Store 5.1.1(v)). */
export default function DeleteAccountButton() {
  const { wallet, publicKey, isExtensionWallet, address, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [steps, setSteps] = useState<DeleteStep[] | null>(null);
  const [finished, setFinished] = useState(false);
  const running = !!steps && !finished;

  const start = async () => {
    setSteps(DELETE_STEPS.map((s) => ({ ...s })));
    const nostrPk = exportLocalNsec(address) ? await getSigner(address).then((s) => s.pubkey).catch(() => undefined) : undefined;
    await deleteAccount(address, { wallet, publicKey, isExtensionWallet }, setSteps);
    setFinished(true);
    wipeLocalData(address, publicKey, nostrPk);
  };

  const close = () => {
    if (running) return;
    if (finished) void logout(address);
    setOpen(false);
    setTyped("");
    setSteps(null);
    setFinished(false);
  };

  return (
    <>
      <button
        className="btn w-full bg-rouge-950/60 text-rouge-300 hover:bg-rouge-900/60"
        onClick={() => setOpen(true)}
      >
        <Trash2 className="h-4 w-4" /> Delete account
      </button>
      {open && (
        <Modal onClose={close} title={finished ? "Account deleted" : "Delete your account?"}>
          {!steps ? (
            <div className="space-y-3 text-sm text-ink-muted">
              <p>This permanently deletes your RouGee account:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>Your @username is released.</li>
                <li>Your posts and profile are deleted from RougeChain.</li>
                <li>The Bluesky account RouGee made for you is deleted.</li>
                <li>Delete requests go out for your Nostr posts, and your Nostr profile is blanked.</li>
                <li>Your keys, messages and settings are erased from this device.</li>
              </ul>
              <p className="text-rouge-300">
                This can't be undone. RouGee runs on open networks, so copies other servers already made
                (Nostr relays, Bluesky mirrors, chain explorers) may stay visible. Any XRGE left in this
                wallet is lost unless you've saved your recovery phrase.
              </p>
              <label className="block pt-1">
                <span className="text-xs">Type {CONFIRM_WORD} to confirm</span>
                <input
                  className="input mt-1 w-full font-mono"
                  value={typed}
                  autoCapitalize="characters"
                  autoComplete="off"
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder={CONFIRM_WORD}
                />
              </label>
              <div className="flex gap-2 pt-1">
                <button className="btn-soft flex-1" onClick={close}>
                  Cancel
                </button>
                <button
                  className="btn flex-1 bg-rouge-600 text-white hover:bg-rouge-500 disabled:opacity-40"
                  disabled={typed.trim().toUpperCase() !== CONFIRM_WORD}
                  onClick={start}
                >
                  Delete forever
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <ul className="space-y-2 text-sm">
                {steps.map((s) => (
                  <li key={s.id} className="flex items-start gap-2">
                    <span className="mt-0.5">
                      {s.status === "running" ? (
                        <Loader2 className="h-4 w-4 animate-spin text-accent-400" />
                      ) : s.status === "done" ? (
                        <Check className="h-4 w-4 text-emerald-400" />
                      ) : s.status === "failed" ? (
                        <X className="h-4 w-4 text-rouge-400" />
                      ) : (
                        <Minus className="h-4 w-4 text-ink-muted" />
                      )}
                    </span>
                    <span className="flex-1">
                      <span className="text-white">{s.label}</span>
                      {s.status === "skipped" && <span className="text-ink-muted"> · nothing to delete</span>}
                      {s.detail && <span className="block text-xs text-ink-muted">{s.detail}</span>}
                    </span>
                  </li>
                ))}
              </ul>
              {finished && (
                <>
                  <p className="text-sm text-ink-muted">
                    {steps.some((s) => s.status === "failed")
                      ? `Some steps didn't finish. Email ${SUPPORT_EMAIL} and we'll remove the rest.`
                      : "Your account has been deleted."}
                  </p>
                  <button className="btn-primary w-full" onClick={close}>
                    Done
                  </button>
                </>
              )}
              {running && <p className="text-xs text-ink-muted">Keep the app open until this finishes.</p>}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
