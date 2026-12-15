import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2, Lock, ChevronDown, Plus, ScanFace, Fingerprint } from "lucide-react";
import { useAuth, getLastAddress } from "@/store/auth";
import { useToast } from "@/components/Toast";
import Logo from "@/components/Logo";
import Avatar from "@/components/Avatar";
import { shortAddress } from "@/lib/format";
import Onboarding from "./Onboarding";
import { unlockWallet } from "@/lib/keystore";
import { MAX_ACCOUNTS } from "@/lib/accountSwitcher";
import {
  BiometricResetError,
  biometricEnabled,
  biometricInfo,
  biometricPassword,
  disableBiometric,
  enableBiometric,
  markBiometricOffered,
  shouldOfferBiometric,
  type BiometricInfo,
} from "@/lib/biometric";

export default function Unlock() {
  const { t } = useTranslation();
  const { wallets, unlock } = useAuth();
  const { toast } = useToast();
  const [selected, setSelected] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [addNew, setAddNew] = useState(false);
  const [bio, setBio] = useState<BiometricInfo>({ available: false, label: "Face ID" });
  // Password verified, waiting on "use Face ID next time?".
  const [offer, setOffer] = useState<string | null>(null);
  const autoPrompted = useRef("");

  useEffect(() => {
    biometricInfo().then(setBio);
  }, []);

  const bioOn = bio.available && !!selected && biometricEnabled(selected);

  // Open Face ID by itself when the screen appears, like a banking app.
  useEffect(() => {
    if (!bioOn || autoPrompted.current === selected) return;
    autoPrompted.current = selected;
    void unlockWithBiometric();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bioOn, selected]);

  async function unlockWithBiometric() {
    if (!selected || busy) return;
    setBusy(true);
    let pw: string | null = null;
    try {
      pw = await biometricPassword(selected, t("unlock.bioReason", "Unlock your RouGee account"));
    } catch (err) {
      if (err instanceof BiometricResetError) toast(err.message, "error");
    }
    if (!pw) {
      setBusy(false);
      return;
    }
    try {
      await unlock(selected, pw);
    } catch {
      // Saved password no longer matches (e.g. account re-imported).
      await disableBiometric(selected);
      toast(t("unlock.bioStale", "Saved password didn't work. Enter your password."), "error");
      setBusy(false);
    }
  }

  async function finishOffer(accept: boolean) {
    const pw = offer;
    if (!pw || !selected) return;
    setBusy(true);
    if (accept) {
      try {
        await enableBiometric(selected, pw);
      } catch {
        toast(t("unlock.bioFailed", "Couldn't turn on biometric unlock. You can try again in Settings."), "error");
      }
    } else {
      markBiometricOffered(selected);
    }
    try {
      await unlock(selected, pw);
    } catch (err) {
      toast(err instanceof Error ? err.message : t("unlock.unlockFailed"), "error");
      setOffer(null);
      setBusy(false);
    }
  }

  useEffect(() => {
    const last = getLastAddress();
    const exists = wallets.some((w) => w.address === last);
    setSelected(exists ? last : wallets[0]?.address ?? "");
  }, [wallets]);

  if (addNew) return <Onboarding />;

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    try {
      if (bio.available && shouldOfferBiometric(selected)) {
        await unlockWallet(selected, password); // throws on a wrong password
        setOffer(password);
        setBusy(false);
        return;
      }
      await unlock(selected, password);
    } catch (err) {
      toast(err instanceof Error ? err.message : t("unlock.unlockFailed"), "error");
      setBusy(false);
    }
  }

  const active = wallets.find((w) => w.address === selected);
  const BioIcon = bio.label === "Face ID" || bio.label === "Face unlock" ? ScanFace : Fingerprint;

  if (offer) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink p-6 pt-[calc(var(--safe-top)+1.5rem)]">
        <div className="card w-full max-w-sm p-6 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
            <BioIcon className="h-8 w-8" />
          </div>
          <h1 className="mb-1 text-xl font-bold">
            {t("unlock.bioOfferTitle", "Unlock with {{method}}?", { method: bio.label })}
          </h1>
          <p className="mb-5 text-sm text-ink-muted">
            {t(
              "unlock.bioOfferBody",
              "Skip typing your password next time. Your password stays encrypted on this phone and only {{method}} can release it.",
              { method: bio.label },
            )}
          </p>
          <button className="btn-primary w-full py-3" disabled={busy} onClick={() => finishOffer(true)}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("unlock.bioUse", "Use {{method}}", { method: bio.label })}
          </button>
          <button className="btn-ghost mt-2 w-full" disabled={busy} onClick={() => finishOffer(false)}>
            {t("unlock.bioNotNow", "Not now")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="kb-center flex min-h-screen items-center justify-center bg-ink p-6 pt-[calc(var(--safe-top)+1.5rem)]">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <Logo size={44} withWordmark />
        </div>

        <div className="card p-6">
          <h1 className="mb-1 text-xl font-bold">{t("unlock.welcomeBack")}</h1>
          <p className="mb-5 text-sm text-ink-muted">
            {t("unlock.subtitle")}
          </p>

          {/* Account picker */}
          <div className="relative mb-4">
            <button
              type="button"
              onClick={() => setShowPicker((s) => !s)}
              className="flex w-full items-center gap-3 rounded-xl border border-ink-border bg-ink-soft px-3 py-2.5 text-left"
            >
              <Avatar seed={active?.address ?? ""} size={34} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">
                  {shortAddress(active?.address ?? "")}
                </div>
                <div className="text-xs text-ink-muted">{t("unlock.account")}</div>
              </div>
              {wallets.length > 1 && (
                <ChevronDown className="h-4 w-4 text-ink-muted" />
              )}
            </button>

            {showPicker && wallets.length > 1 && (
              <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-xl border border-ink-border bg-ink-card shadow-xl">
                {wallets.map((w) => (
                  <button
                    key={w.address}
                    type="button"
                    onClick={() => {
                      setSelected(w.address);
                      setShowPicker(false);
                    }}
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-white/5"
                  >
                    <Avatar seed={w.address} size={30} />
                    <span className="truncate text-sm">
                      {shortAddress(w.address)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={handleUnlock} className="space-y-3">
            <input
              type="password"
              className="input"
              placeholder={t("unlock.password")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus={!bioOn}
            />
            <button
              type="submit"
              className="btn-primary w-full py-3"
              disabled={busy || !selected || !password}
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <Lock className="h-4 w-4" /> {t("unlock.unlock")}
                </>
              )}
            </button>
          </form>
          {bioOn && (
            <button
              type="button"
              className="btn-soft mt-3 w-full py-3"
              disabled={busy}
              onClick={() => unlockWithBiometric()}
            >
              <BioIcon className="h-4 w-4" />
              {t("unlock.bioUnlock", "Unlock with {{method}}", { method: bio.label })}
            </button>
          )}
        </div>

        {wallets.length < MAX_ACCOUNTS ? (
          <button
            className="btn-ghost mt-4 w-full"
            onClick={() => setAddNew(true)}
          >
            <Plus className="h-4 w-4" /> {t("unlock.createOther")}
          </button>
        ) : (
          <p className="mt-4 text-center text-xs text-ink-muted">
            {t("unlock.maxAccounts", "This phone has {{n}} accounts, the most it can hold. Remove one in Settings to add another.", { n: MAX_ACCOUNTS })}
          </p>
        )}
      </div>
    </div>
  );
}
