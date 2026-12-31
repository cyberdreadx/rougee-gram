import { useEffect, useState } from "react";
import { AtSign, Check, Loader2, X } from "lucide-react";
import { useToast } from "./Toast";
import { useAuth } from "@/store/auth";
import { useMyUsername, useRegisterUsername } from "@/hooks/useUsername";
import { useMyProfile } from "@/hooks/useProfile";
import {
  isUsernameAvailable,
  normalizeUsername,
  validateUsername,
  USERNAME_MAX,
} from "@/lib/username";
import { cn } from "@/lib/utils";

/** A handle guess from the display name ("Cyber Dread!" → "cyberdread"). */
function suggestFrom(name?: string): string {
  const s = (name ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, USERNAME_MAX);
  return s.length >= 3 ? s : "";
}

/**
 * The "claim a @username" form: live availability check + on-chain claim.
 * Used in Settings and in the ClaimUsernameNudge card.
 */
export function ClaimUsernameForm({
  initial = "",
  onClaimed,
  compact,
}: {
  initial?: string;
  onClaimed?: (handle: string) => void;
  compact?: boolean;
}) {
  const { toast } = useToast();
  const register = useRegisterUsername();
  const [value, setValue] = useState(initial);
  const [status, setStatus] = useState<"idle" | "checking" | "available" | "taken" | "invalid">(
    "idle",
  );

  // A suggestion can arrive after mount (profile loads late) — use it if the
  // field is still untouched.
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!touched && initial) setValue(initial);
  }, [initial, touched]);

  const normalized = normalizeUsername(value);
  const error = value ? validateUsername(value) : null;

  // Debounced availability check as the user types.
  useEffect(() => {
    if (!value) return setStatus("idle");
    if (error) return setStatus("invalid");
    setStatus("checking");
    let active = true;
    const t = setTimeout(async () => {
      const ok = await isUsernameAvailable(normalized);
      if (active) setStatus(ok ? "available" : "taken");
    }, 450);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [value, normalized, error]);

  function claim() {
    register.mutate(normalized, {
      onSuccess: () => {
        toast(`@${normalized} is yours 🎉 Friends can tag you now.`, "success");
        setValue("");
        setStatus("idle");
        onClaimed?.(normalized);
      },
      onError: (e) => toast(e instanceof Error ? e.message : "Couldn't claim it.", "error"),
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 rounded-xl bg-ink-soft px-3">
        <span className="text-ink-muted">@</span>
        <input
          className="min-w-0 flex-1 bg-transparent py-2.5 text-sm outline-none"
          placeholder="username"
          aria-label="Username"
          value={value}
          maxLength={USERNAME_MAX + 1}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          onChange={(e) => {
            setTouched(true);
            setValue(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && status === "available" && !register.isPending) claim();
          }}
        />
        {status === "checking" && <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />}
        {status === "available" && <Check className="h-4 w-4 text-emerald-400" />}
      </div>
      <div className="min-h-[1rem] text-xs">
        {error ? (
          <span className="text-rouge-400">{error}</span>
        ) : status === "taken" ? (
          <span className="text-rouge-400">@{normalized} is taken.</span>
        ) : status === "available" ? (
          <span className="text-emerald-400">@{normalized} is available.</span>
        ) : null}
      </div>
      <button
        className={cn("btn-primary w-full", compact ? "py-2" : "py-2.5")}
        disabled={status !== "available" || register.isPending}
        onClick={claim}
      >
        {register.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          `Claim @${normalized || "username"}`
        )}
      </button>
      <p className="text-[11px] text-ink-muted">
        Registered on RougeChain (a tiny XRGE fee). Letters, numbers, and underscores.
      </p>
    </div>
  );
}

const DISMISS_KEY = "rougee:claim-nudge-dismissed";
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

function snoozed(): boolean {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY)) || 0;
    return Date.now() - at < SNOOZE_MS;
  } catch {
    return false;
  }
}

/**
 * "Claim your @username so friends can tag you" — shown to signed-in people
 * who haven't claimed a handle yet. Without one they can't be @mentioned or
 * tagged (and never get those notifications). "Not now" snoozes it for a week
 * everywhere it appears.
 */
export default function ClaimUsernameNudge({ className }: { className?: string }) {
  const { publicKey } = useAuth();
  const { data: handle, isLoading, isError } = useMyUsername();
  const profile = useMyProfile();
  const [hidden, setHidden] = useState(snoozed);
  const [open, setOpen] = useState(false);
  const [claimed, setClaimed] = useState(false);

  if (!publicKey || isLoading || isError || handle || hidden || claimed) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
    setHidden(true);
  };

  return (
    <div
      className={cn(
        "relative rounded-2xl border border-rouge-500/30 bg-gradient-to-br from-rouge-600/15 to-transparent p-4",
        className,
      )}
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="Not now"
        className="absolute right-2 top-2 rounded-full p-1.5 text-ink-muted hover:bg-white/10 hover:text-white"
      >
        <X className="h-4 w-4" />
      </button>
      <div className="flex items-start gap-3 pr-6">
        <span className="mt-0.5 rounded-full bg-rouge-600/25 p-2">
          <AtSign className="h-4 w-4 text-rouge-300" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white">Claim your @username</p>
          <p className="mt-0.5 text-xs text-ink-muted">
            So friends can find you, @mention you and tag you in posts — and you get notified
            when they do.
          </p>
        </div>
      </div>
      {open ? (
        <div className="mt-3">
          <ClaimUsernameForm
            compact
            initial={suggestFrom(profile?.name)}
            onClaimed={() => setClaimed(true)}
          />
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <button className="btn-primary flex-1 py-2 text-sm" onClick={() => setOpen(true)}>
            Claim username
          </button>
          <button className="btn-ghost px-4 py-2 text-sm" onClick={dismiss}>
            Not now
          </button>
        </div>
      )}
    </div>
  );
}
