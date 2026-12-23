import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Copy,
  Check,
  Loader2,
  ArrowLeft,
  Eye,
  EyeOff,
  Plug,
} from "lucide-react";
import { useAuth } from "@/store/auth";
import { useToast } from "@/components/Toast";
import { markWelcomePending } from "@/lib/starter";
import Logo from "@/components/Logo";
import WelcomeWall from "@/components/WelcomeWall";
import GuestFeed from "@/components/GuestFeed";
import { cn } from "@/lib/utils";
import { Link } from "react-router-dom";

type View = "welcome" | "signin" | "peek" | "create" | "backup" | "import-mnemonic" | "import-keys";

/**
 * `adding`: opened from the account switcher while signed in — no guest peek
 * or browser-wallet connect, and `onDone` runs once the account is signed in.
 */
export default function Onboarding({
  adding = false,
  onDone,
}: { adding?: boolean; onDone?: () => void } = {}) {
  const {
    createWallet,
    finalizeOnboarding,
    importMnemonic,
    importKeys,
    connectExtension,
    extensionDetected,
    host,
  } = useAuth();
  const { t } = useTranslation();
  const isQwalla = host === "qwalla";
  const walletName = isQwalla ? t("onboarding.qwalla") : t("onboarding.extension");
  const { toast } = useToast();
  const [view, setView] = useState<View>("welcome");
  const [busy, setBusy] = useState(false);

  // shared form state
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [mnemonic, setMnemonic] = useState("");
  const [importPhrase, setImportPhrase] = useState("");
  const [pubKey, setPubKey] = useState("");
  const [privKey, setPrivKey] = useState("");
  const [copied, setCopied] = useState(false);
  const [savedConfirmed, setSavedConfirmed] = useState(false);

  function validatePw(): string | null {
    if (password.length < 8) return t("onboarding.pwMin8");
    if (password !== confirm) return t("onboarding.pwMismatch");
    return null;
  }

  async function handleCreate() {
    const err = validatePw();
    if (err) return toast(err, "error");
    setBusy(true);
    try {
      const { mnemonic: m } = await createWallet(password);
      setMnemonic(m);
      setView("backup");
    } catch (e) {
      toast(e instanceof Error ? e.message : t("onboarding.createFailed"), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleImportMnemonic() {
    const err = validatePw();
    if (err) return toast(err, "error");
    const words = importPhrase.trim().split(/\s+/).length;
    if (words !== 12 && words !== 24) {
      return toast(t("onboarding.enterPhrase"), "error");
    }
    setBusy(true);
    try {
      await importMnemonic(importPhrase, password);
      toast(t("onboarding.imported"), "success");
      onDone?.();
    } catch (e) {
      toast(e instanceof Error ? e.message : t("onboarding.importFailed"), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleImportKeys() {
    const err = validatePw();
    if (err) return toast(err, "error");
    if (!pubKey.trim() || !privKey.trim()) {
      return toast(t("onboarding.keysRequired"), "error");
    }
    setBusy(true);
    try {
      await importKeys(pubKey, privKey, password);
      toast(t("onboarding.imported"), "success");
      onDone?.();
    } catch (e) {
      toast(e instanceof Error ? e.message : t("onboarding.importFailed"), "error");
    } finally {
      setBusy(false);
    }
  }

  function copyMnemonic() {
    navigator.clipboard.writeText(mnemonic).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }

  if (view === "peek") {
    return (
      <GuestFeed
        onBack={() => setView("welcome")}
        onJoin={() => setView("create")}
        onLogin={() => setView("import-mnemonic")}
      />
    );
  }

  const front = view === "welcome" && !adding;
  const terms = (
    <p className="text-center text-xs leading-relaxed text-ink-muted">
      By continuing you agree to our{" "}
      <Link to="/terms" className="text-rouge-400 underline">
        Terms of Use
      </Link>{" "}
      and{" "}
      <Link to="/privacy" className="text-rouge-400 underline">
        Privacy Policy
      </Link>
      . No tolerance for objectionable content or abuse.
    </p>
  );
  const connectButton = (primary: boolean) => (
    <button
      className={cn("w-full justify-center gap-2 py-3.5", primary ? "btn-primary" : "btn-soft")}
      onClick={async () => {
        setBusy(true);
        try {
          await connectExtension();
        } catch (e) {
          toast(e instanceof Error ? e.message : t("onboarding.connectFailed", { wallet: walletName }), "error");
        } finally {
          setBusy(false);
        }
      }}
      disabled={busy}
    >
      <Plug className="h-4 w-4" /> {isQwalla ? t("onboarding.continueQwalla") : t("onboarding.connectExtension")}
    </button>
  );
  // Inside Qwalla the wallet is already there, so it leads.
  const qwallaFirst = extensionDetected && isQwalla;

  return (
    <div className="flex min-h-[100dvh] flex-col bg-ink md:flex-row">
      {/* The wall fills what the text leaves free on a phone, and the left side on a computer. */}
      <div className={cn("relative min-h-[11rem] flex-1 md:block", !front && "hidden", adding && "md:hidden")}>
        <WelcomeWall className="absolute inset-0" />
        <div className="absolute inset-0 bg-gradient-to-b from-black/80 via-transparent via-35% to-ink md:bg-gradient-to-r md:from-black/40 md:via-transparent md:to-ink" />
        <div className="absolute left-6 top-[calc(var(--safe-top)+1.25rem)] md:left-10 md:top-10">
          <Logo size={36} withWordmark />
        </div>
      </div>

      <div
        className={cn(
          "flex justify-center px-6 pb-[max(var(--safe-bottom),1.25rem)] md:w-[30rem] md:shrink-0 md:items-center md:px-10 md:py-10",
          front ? "relative -mt-10 md:mt-0" : "min-h-[100dvh] items-center pt-[calc(var(--safe-top)+1.5rem)] md:min-h-0",
          adding && "md:w-full",
        )}
      >
          <div className="w-full max-w-sm">
            {!front && (
              <div className={cn("mb-8", !adding && "md:hidden")}>
                <Logo size={36} withWordmark />
              </div>
            )}

            {view === "welcome" && (
              <div className="animate-fade-in">
                {adding ? (
                  <h1 className="mb-6 text-2xl font-bold">{t("onboarding.addTitle")}</h1>
                ) : (
                  <>
                    <h1 className="whitespace-pre-line text-[clamp(2rem,9.2vw,2.45rem)] font-extrabold leading-[1.05] tracking-tight md:text-[2.6rem]">
                      {t("onboarding.heroTitle")}
                    </h1>
                    <p className="mb-6 mt-3 text-[15px] leading-relaxed text-white/70">{t("onboarding.heroBody")}</p>
                  </>
                )}
                <div className="space-y-3">
                  {qwallaFirst && !adding && connectButton(true)}
                  <button
                    className={cn("w-full py-3.5", qwallaFirst && !adding ? "btn-soft" : "btn-primary")}
                    onClick={() => setView("create")}
                  >
                    {t("onboarding.createAccount")}
                  </button>
                  <button className="btn-soft w-full py-3.5" onClick={() => setView("signin")}>
                    {t("onboarding.haveAccount")}
                  </button>
                </div>
                {!adding && (
                  <div className="mb-4 mt-1 flex justify-center gap-6 text-sm font-medium">
                    <button className="py-2.5 text-rouge-400 hover:text-rouge-300" onClick={() => setView("peek")}>
                      {t("onboarding.peekCta")}
                    </button>
                    <Link to="/about" className="py-2.5 text-white/70 hover:text-white">
                      {t("onboarding.howItWorks")}
                    </Link>
                  </div>
                )}
                <div className={cn(adding && "mt-6")}>{terms}</div>
              </div>
            )}

            {view === "signin" && (
              <div className="animate-fade-in">
                <BackButton onClick={() => setView("welcome")} />
                <h2 className="mt-4 text-2xl font-bold">{t("onboarding.signInTitle")}</h2>
                <p className="mb-6 mt-2 text-sm leading-relaxed text-ink-muted">{t("onboarding.signInBody")}</p>
                <div className="space-y-3">
                  <button className="btn-primary w-full py-3.5" onClick={() => setView("import-mnemonic")}>
                    {t("onboarding.usePhrase")}
                  </button>
                  {extensionDetected && !adding && connectButton(false)}
                  <button className="btn-ghost w-full py-3" onClick={() => setView("import-keys")}>
                    {t("onboarding.importRawKeys")}
                  </button>
                </div>
                {extensionDetected && !adding && (
                  <p className="mt-4 text-center text-xs text-ink-muted">{t("onboarding.custodyNote", { wallet: walletName })}</p>
                )}
                <div className="mt-6">{terms}</div>
              </div>
            )}

            {view === "create" && (
              <div className="animate-fade-in space-y-4">
                <BackButton onClick={() => setView("welcome")} />
                <h2 className="text-2xl font-bold">{t("onboarding.setPassword")}</h2>
                <p className="text-sm text-ink-muted">
                  {t("onboarding.setPasswordBody")}
                </p>
                <PasswordFields
                  {...{ password, setPassword, confirm, setConfirm, showPw, setShowPw }}
                />
                <button
                  className="btn-primary w-full py-3"
                  onClick={handleCreate}
                  disabled={busy}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("onboarding.createAccountBtn")}
                </button>
              </div>
            )}

            {view === "backup" && (
              <div className="animate-fade-in space-y-4">
                <h2 className="text-2xl font-bold">{t("onboarding.savePhrase")}</h2>
                <p className="text-sm text-ink-muted">
                  {t("onboarding.savePhraseBody")}
                </p>
                <div className="grid grid-cols-2 gap-2 rounded-xl border border-ink-border bg-ink-soft p-3 text-sm sm:grid-cols-3">
                  {mnemonic.split(/\s+/).map((word, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <span className="w-5 text-right text-xs text-ink-muted">
                        {i + 1}
                      </span>
                      <span className="font-mono">{word}</span>
                    </div>
                  ))}
                </div>
                <button className="btn-soft w-full" onClick={copyMnemonic}>
                  {copied ? (
                    <>
                      <Check className="h-4 w-4" /> {t("onboarding.copied")}
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" /> {t("onboarding.copyPhrase")}
                    </>
                  )}
                </button>
                <label className="flex items-start gap-2.5 text-sm text-ink-muted">
                  <input
                    type="checkbox"
                    checked={savedConfirmed}
                    onChange={(e) => setSavedConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-rouge-600"
                  />
                  {t("onboarding.savedConfirm")}
                </label>
                <button
                  className="btn-primary w-full py-3"
                  disabled={!savedConfirmed}
                  onClick={async () => {
                    markWelcomePending();
                    await finalizeOnboarding();
                    toast(t("onboarding.welcomeToast"), "success");
                    onDone?.();
                  }}
                >
                  {t("onboarding.enterRouge")}
                </button>
              </div>
            )}

            {view === "import-mnemonic" && (
              <div className="animate-fade-in space-y-4">
                <BackButton onClick={() => setView("signin")} />
                <h2 className="text-2xl font-bold">{t("onboarding.recoveryPhrase")}</h2>
                <textarea
                  className="input h-24 resize-none font-mono"
                  placeholder={t("onboarding.phrasePlaceholder")}
                  value={importPhrase}
                  onChange={(e) => setImportPhrase(e.target.value)}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
                <PasswordFields
                  {...{ password, setPassword, confirm, setConfirm, showPw, setShowPw }}
                />
                <button
                  className="btn-primary w-full py-3"
                  onClick={handleImportMnemonic}
                  disabled={busy}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("onboarding.importAccount")}
                </button>
              </div>
            )}

            {view === "import-keys" && (
              <div className="animate-fade-in space-y-4">
                <BackButton onClick={() => setView("signin")} />
                <h2 className="text-2xl font-bold">{t("onboarding.importRawKeysTitle")}</h2>
                <div>
                  <label className="label">{t("onboarding.publicKeyHex")}</label>
                  <textarea
                    className="input h-16 resize-none font-mono text-xs"
                    value={pubKey}
                    onChange={(e) => setPubKey(e.target.value)}
                    spellCheck={false}
                  />
                </div>
                <div>
                  <label className="label">{t("onboarding.privateKeyHex")}</label>
                  <textarea
                    className="input h-16 resize-none font-mono text-xs"
                    value={privKey}
                    onChange={(e) => setPrivKey(e.target.value)}
                    spellCheck={false}
                  />
                </div>
                <PasswordFields
                  {...{ password, setPassword, confirm, setConfirm, showPw, setShowPw }}
                />
                <button
                  className="btn-primary w-full py-3"
                  onClick={handleImportKeys}
                  disabled={busy}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("onboarding.importAccount")}
                </button>
              </div>
            )}
          </div>
      </div>
    </div>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button className="btn-ghost -ml-2 h-8 px-2 text-sm" onClick={onClick}>
      <ArrowLeft className="h-4 w-4" /> {t("onboarding.back")}
    </button>
  );
}

function PasswordFields(props: {
  password: string;
  setPassword: (v: string) => void;
  confirm: string;
  setConfirm: (v: string) => void;
  showPw: boolean;
  setShowPw: (v: boolean) => void;
}) {
  const { t } = useTranslation();
  const { password, setPassword, confirm, setConfirm, showPw, setShowPw } = props;
  return (
    <div className="space-y-3">
      <div className="relative">
        <input
          type={showPw ? "text" : "password"}
          className="input pr-10"
          placeholder={t("onboarding.pwPlaceholder")}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <button
          type="button"
          className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-white"
          onClick={() => setShowPw(!showPw)}
          tabIndex={-1}
        >
          {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
      <input
        type={showPw ? "text" : "password"}
        className={cn("input", confirm && confirm !== password && "border-rouge-500/60")}
        placeholder={t("onboarding.confirmPwPlaceholder")}
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
      />
    </div>
  );
}
