import { useEffect, useState } from "react";
import { Cloud, EyeOff, Loader2, ExternalLink } from "lucide-react";
import { useAuth } from "@/store/auth";
import { useToast } from "@/components/Toast";
import { connectBluesky, disconnectBluesky, useBskySession } from "@/lib/bsky";
import { bskyAutoEnabled, bskyAutoOff, ensureBlueskyAccount, setBskyAutoOff } from "@/lib/bskyAuto";
import { useMyProfile } from "@/hooks/useProfile";
import { useMyUsername } from "@/hooks/useUsername";
import { setAdultMode, useAdultMode, useIphoneNsfw } from "@/lib/contentPrefs";
import { isNative } from "@/lib/native";
import { readIphoneNsfw, saveIphoneNsfw } from "@/lib/nsfwSync";
import { cn } from "@/lib/utils";

function Card({
  icon,
  title,
  children,
  id,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className="card overflow-hidden scroll-mt-20">
      <div className="flex items-center gap-2 border-b border-ink-border px-4 py-3">
        <span className="text-rouge-400">{icon}</span>
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>
      <div className="space-y-3 p-4">{children}</div>
    </section>
  );
}

export function Switch({
  on,
  onChange,
  label,
}: {
  on: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors",
        on ? "bg-rouge-600" : "bg-white/15",
      )}
    >
      <span
        className={cn(
          "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
          on ? "translate-x-5" : "translate-x-0",
        )}
      />
    </button>
  );
}

/** Connect a Bluesky account (handle + app password) to like, comment, repost,
 *  follow and cross-post from RouGee. */
export function BlueskySection() {
  const { address, wallet, isExtensionWallet } = useAuth();
  const owner = address || "anon";
  const profile = useMyProfile();
  const { data: username } = useMyUsername();
  const canAuto = bskyAutoEnabled() && !!wallet?.privateKey && !isExtensionWallet;
  const [autoBusy, setAutoBusy] = useState(false);

  async function turnOnAuto() {
    setAutoBusy(true);
    setError(null);
    setBskyAutoOff(owner, false);
    try {
      const s = await ensureBlueskyAccount({
        owner,
        wallet,
        isExtensionWallet,
        username,
        profile: profile ? { name: profile.name, bio: profile.bio, avatarRef: profile.avatarRef } : undefined,
      });
      if (s) toast(`You're on Bluesky as @${s.handle}`, "success");
    } catch (e) {
      setError((e as Error).message || "Couldn't set up your Bluesky account");
    } finally {
      setAutoBusy(false);
    }
  }
  const session = useBskySession(owner);
  const { toast } = useToast();
  const [handle, setHandle] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Arriving from a "Connect Bluesky" prompt (/settings#bluesky): scroll here.
  useEffect(() => {
    if (window.location.hash !== "#bluesky") return;
    const t = window.setTimeout(
      () => document.getElementById("bluesky")?.scrollIntoView({ behavior: "smooth", block: "start" }),
      300,
    );
    return () => window.clearTimeout(t);
  }, []);

  async function connect() {
    if (!handle.trim() || !pw.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const s = await connectBluesky(owner, handle, pw);
      setPw("");
      toast(`Connected @${s.handle}`, "success");
    } catch (e) {
      setError((e as Error).message || "Couldn't connect");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card id="bluesky" icon={<Cloud className="h-4 w-4" />} title="Bluesky">
      {session ? (
        <>
          <div className="flex items-center gap-3">
            {session.avatar ? (
              <img src={session.avatar} alt="" className="h-10 w-10 rounded-full object-cover" />
            ) : (
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-sky-500/20 text-sky-300">
                <Cloud className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{session.displayName || session.handle}</div>
              <div className="truncate text-xs text-ink-muted">@{session.handle}</div>
            </div>
            <button
              className="btn-soft shrink-0 px-3 py-1.5 text-xs"
              onClick={() => {
                // Don't silently sign the automatic account back in.
                if (session.auto) setBskyAutoOff(owner, true);
                disconnectBluesky(owner);
                toast("Bluesky disconnected", "success");
              }}
            >
              Disconnect
            </button>
          </div>
          {session.auto && (
            <p className="text-xs text-ink-muted">
              Your Bluesky account was created automatically with RouGee — it follows your RouGee profile, and
              claiming a username renames it to match.
            </p>
          )}
          <p className="text-xs text-ink-muted">
            Likes, comments, reposts and follows on Bluesky reels go out as @{session.handle}. Turn on "Also
            post to Bluesky" when creating a post to share it there too.
          </p>
        </>
      ) : (
        <>
          {canAuto && (
            <div className="rounded-lg border border-sky-400/20 bg-sky-400/5 p-3">
              <p className="text-sm">
                {bskyAutoOff(owner) ? "Your RouGee Bluesky account is turned off." : "Setting up your Bluesky account…"}
              </p>
              <button className="btn-primary mt-2 w-full py-2 text-sm" disabled={autoBusy} onClick={turnOnAuto}>
                {autoBusy ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : "Use my RouGee Bluesky account"}
              </button>
              <p className="mt-2 text-xs text-ink-muted">Or connect an existing Bluesky account below.</p>
            </div>
          )}
          <p className="text-sm text-ink-muted">
            Connect your Bluesky account to like, comment, repost and follow Bluesky creators right here, and
            share your RouGee posts to Bluesky.
          </p>
          <input
            className="input w-full"
            placeholder="Handle (e.g. you.bsky.social)"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="email"
          />
          <input
            className="input w-full font-mono"
            type="password"
            placeholder="App password (xxxx-xxxx-xxxx-xxxx)"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && connect()}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          {error && <p className="text-xs text-rouge-400">{error}</p>}
          <button
            className="btn-primary w-full py-2.5 text-sm"
            disabled={busy || !handle.trim() || !pw.trim()}
            onClick={connect}
          >
            {busy ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : "Connect Bluesky"}
          </button>
          <p className="text-xs text-ink-muted">
            Use an <strong className="text-white/80">app password</strong>, not your main password — you can
            revoke it any time.{" "}
            <a
              href="https://bsky.app/settings/app-passwords"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-0.5 text-rouge-400 hover:underline"
            >
              Create one <ExternalLink className="h-3 w-3" />
            </a>
          </p>
        </>
      )}
    </Card>
  );
}

/**
 * NSFW posts: covered by default, and adults can turn the covers off. In the
 * iPhone app they're hidden instead, until switched on here on the website.
 */
export function SensitiveContentSection() {
  const mode = useAdultMode();
  return (
    <Card icon={<EyeOff className="h-4 w-4" />} title="Sensitive content">
      {mode === "hide" ? (
        <HiddenOnIphone />
      ) : (
        <>
          <AdultSwitch
            title="Show NSFW posts without a cover"
            about="NSFW posts (nudity, sexual, graphic) are covered until you tap them, unless this is on."
            on={mode === "show"}
            onChange={(v) => setAdultMode(v ? "show" : "blur")}
          />
          {!isNative && <IphoneSwitch />}
        </>
      )}
    </Card>
  );
}

/** The iPhone app, while NSFW is off: says so, and can look for the website's switch again. */
function HiddenOnIphone() {
  const { address } = useAuth();
  const { toast } = useToast();
  const [checking, setChecking] = useState(false);
  const check = async () => {
    if (!address) return;
    setChecking(true);
    const on = await readIphoneNsfw(address);
    setChecking(false);
    if (on) toast("NSFW posts are on. They stay behind a cover until you tap them.", "success");
    else toast(on === false ? "NSFW posts are still off for this account." : "No change found for this account.");
  };
  return (
    <div data-testid="nsfw-iphone-off">
      <div className="text-sm font-medium">NSFW posts are hidden</div>
      <div className="mt-0.5 text-xs text-ink-muted">
        This is set for your account on the website: rougee.app, Settings, Sensitive content.
      </div>
      <button className="btn-soft mt-3 w-full py-2 text-sm" disabled={checking} onClick={() => void check()}>
        {checking ? "Checking…" : "Check again"}
      </button>
    </div>
  );
}

/** Website only: the account's setting for the iPhone app. */
function IphoneSwitch() {
  const { address, publicKey } = useAuth();
  const { toast } = useToast();
  const on = useIphoneNsfw(address);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (address) void readIphoneNsfw(address);
  }, [address]);
  const save = async (v: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await saveIphoneNsfw(address, publicKey, v);
      toast(v ? "NSFW posts are on in your iPhone app. Reopen it to see them." : "NSFW posts are hidden in your iPhone app.", "success");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AdultSwitch
      title="Show NSFW posts in the iPhone app"
      about={busy ? "Saving…" : "The iPhone app hides them unless this is on. They still have a cover. Only you can see this setting."}
      on={on}
      onChange={(v) => void save(v)}
    />
  );
}

/** A switch that asks for 18+ before turning on. */
function AdultSwitch({
  title,
  about,
  on,
  onChange,
}: {
  title: string;
  about: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium">{title}</div>
          <div className="text-xs text-ink-muted">{about}</div>
        </div>
        <Switch label={title} on={on} onChange={(v) => (v ? setConfirming(true) : onChange(false))} />
      </div>
      {confirming && (
        <div className="rounded-lg border border-rouge-500/30 bg-rouge-500/10 p-3 text-sm">
          <p>You must be 18 or older to view adult content. Are you 18+?</p>
          <div className="mt-2 flex gap-2">
            <button
              className="btn-primary flex-1 py-1.5 text-xs"
              onClick={() => {
                onChange(true);
                setConfirming(false);
              }}
            >
              I'm 18 or older
            </button>
            <button className="btn-soft flex-1 py-1.5 text-xs" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </>
  );
}
