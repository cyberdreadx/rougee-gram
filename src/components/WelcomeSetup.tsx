import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useAuth } from "@/store/auth";
import { useProfile } from "@/hooks/useProfile";
import { useSuggestedUsers } from "@/hooks/useSocial";
import { useFollowMany } from "@/hooks/useStarterFollows";
import { useMyUsername } from "@/hooks/useUsername";
import { getProfile } from "@/lib/bsky";
import { hasAcceptedTerms } from "@/lib/moderation";
import { NOSTR_RELAYS, getPool, parseProfile } from "@/lib/nostrFeed";
import { displayName } from "@/lib/profile";
import { INTERESTS, starterPeople, WELCOME_EVENT, welcomeDone, welcomePending, type StarterPerson } from "@/lib/starter";
import { recordTaste } from "@/lib/taste";
import { cn } from "@/lib/utils";
import Avatar from "./Avatar";
import { ClaimUsernameForm } from "./ClaimUsername";
import { useToast } from "./Toast";

const ready = () => {
  try {
    return welcomePending() && hasAcceptedTerms() && localStorage.getItem("rougee-gram:tutorial-seen") === "1";
  } catch {
    return false;
  }
};

/** New accounts, once: pick a name, say what you're into, follow a few people. */
export default function WelcomeSetup() {
  const [open, setOpen] = useState(ready);
  useEffect(() => {
    const on = () => setOpen(ready());
    window.addEventListener(WELCOME_EVENT, on);
    // Adding a second account skips the intro, so there's no event to wait for.
    const t = window.setTimeout(on, 1500);
    return () => {
      window.removeEventListener(WELCOME_EVENT, on);
      window.clearTimeout(t);
    };
  }, []);
  if (!open) return null;
  return (
    <Steps
      onDone={() => {
        welcomeDone();
        setOpen(false);
      }}
    />
  );
}

function Steps({ onDone }: { onDone: () => void }) {
  const { publicKey } = useAuth();
  const { toast } = useToast();
  const { data: username, isFetched } = useMyUsername();
  const [step, setStep] = useState<"name" | "interests" | "people">("name");
  const [picked, setPicked] = useState<string[]>([]);
  const { suggestions } = useSuggestedUsers(4);
  const people = useMemo(() => starterPeople(picked), [picked]);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const followMany = useFollowMany();

  // Already has a name (an account restored elsewhere): nothing to ask.
  useEffect(() => {
    if (isFetched && username) setStep((s) => (s === "name" ? "interests" : s));
  }, [isFetched, username]);

  const toggle = (id: string) =>
    setSkipped((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const rouge = suggestions.filter((pk) => !skipped.has(pk));
  const others = people.filter((p) => !skipped.has(p.id));
  const count = rouge.length + others.length;

  const finish = () => {
    onDone();
    if (!count) return;
    toast(`Following ${count} ${count === 1 ? "account" : "accounts"}`, "success");
    void followMany(rouge, others).then((failed) => {
      if (failed) toast(`${failed} on RouGee didn't go through. Try them again from Explore.`, "error");
    });
  };

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center" role="dialog" aria-label="Welcome">
      <div className="glass animate-slide-up flex max-h-[88vh] w-full max-w-md flex-col rounded-t-3xl p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:rounded-3xl sm:pb-6">
        {step === "name" && (
          <>
            <h2 className="text-xl font-bold">Pick your name</h2>
            <p className="mb-4 mt-1 text-sm text-ink-muted">So friends can find you. You can also do this later in Settings.</p>
            <ClaimUsernameForm onClaimed={() => setStep("interests")} />
            <button className="btn-ghost mt-3 w-full py-3" onClick={() => setStep("interests")}>
              Not now
            </button>
          </>
        )}

        {step === "interests" && (
          <>
            <h2 className="text-xl font-bold">What are you into?</h2>
            <p className="mb-4 mt-1 text-sm text-ink-muted">Pick a few and we'll fill your feed. This stays on your device.</p>
            <div className="flex flex-wrap gap-2 overflow-y-auto">
              {INTERESTS.map((i) => {
                const on = picked.includes(i.id);
                return (
                  <button
                    key={i.id}
                    aria-pressed={on}
                    onClick={() => setPicked((p) => (on ? p.filter((x) => x !== i.id) : [...p, i.id]))}
                    className={cn(
                      "rounded-full border px-4 py-2.5 text-sm font-semibold transition active:scale-95",
                      on ? "border-rouge-500 bg-rouge-600/25 text-white" : "border-white/10 bg-white/5 text-white/80",
                    )}
                  >
                    {i.emoji} {i.label}
                  </button>
                );
              })}
            </div>
            <button
              className="btn-primary mt-6 w-full py-3"
              onClick={() => {
                const tags = INTERESTS.filter((i) => picked.includes(i.id)).flatMap((i) => i.tags);
                if (tags.length) recordTaste(publicKey, { tags: [...new Set(tags)], weight: 2 });
                setStep("people");
              }}
            >
              {picked.length ? "Next" : "Skip"}
            </button>
          </>
        )}

        {step === "people" && (
          <>
            <h2 className="text-xl font-bold">Follow some people</h2>
            <p className="mb-3 mt-1 text-sm text-ink-muted">Tap anyone you don't want. Who you follow is public.</p>
            <div className="-mx-2 min-h-0 flex-1 overflow-y-auto">
              {suggestions.map((pk) => (
                <RougePick key={pk} pubkey={pk} on={!skipped.has(pk)} onToggle={() => toggle(pk)} />
              ))}
              {people.map((p) => (
                <OtherPick key={p.id} person={p} on={!skipped.has(p.id)} onToggle={() => toggle(p.id)} />
              ))}
            </div>
            <button className="btn-primary mt-4 w-full py-3" onClick={finish}>
              {count ? `Follow ${count} and start` : "Start without following"}
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

const NET = { rouge: "RouGee", bsky: "Bluesky", nostr: "Nostr" };

function RougePick({ pubkey, on, onToggle }: { pubkey: string; on: boolean; onToggle: () => void }) {
  const { data: p } = useProfile(pubkey);
  if (!p) return null;
  return <Pick id={pubkey} name={displayName(p)} about={p.bio || "Active on RouGee"} avatar={p.avatarRef} net="rouge" on={on} onToggle={onToggle} />;
}

function OtherPick({ person, on, onToggle }: { person: StarterPerson; on: boolean; onToggle: () => void }) {
  const { data: avatar } = useQuery({
    queryKey: ["starter-avatar", person.id],
    staleTime: Infinity,
    queryFn: async () => {
      if (person.net === "bsky") return (await getProfile(person.id)).avatar ?? "";
      const e = await getPool().get(NOSTR_RELAYS, { kinds: [0], authors: [person.id] }, { maxWait: 4000 });
      return (e && parseProfile(e.content)?.picture) || "";
    },
  });
  return <Pick id={person.id} name={person.name} about={person.about} avatar={avatar} net={person.net} on={on} onToggle={onToggle} />;
}

function Pick(p: { id: string; name: string; about: string; avatar?: string; net: keyof typeof NET; on: boolean; onToggle: () => void }) {
  return (
    <button
      onClick={p.onToggle}
      aria-pressed={p.on}
      data-testid="starter-pick"
      className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-white/5"
    >
      <Avatar refUri={p.avatar} seed={p.id} name={p.name} size={40} resize />
      <span className="min-w-0 flex-1 leading-snug">
        <span className="flex items-baseline gap-1.5">
          <span className="truncate text-sm font-semibold">{p.name}</span>
          <span className="shrink-0 text-[11px] text-ink-muted">{NET[p.net]}</span>
        </span>
        <span className="block truncate text-xs text-ink-muted">{p.about}</span>
      </span>
      <span
        className={cn(
          "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border",
          p.on ? "border-rouge-500 bg-rouge-600 text-white" : "border-white/25",
        )}
      >
        {p.on && <Check className="h-4 w-4" />}
      </span>
    </button>
  );
}
