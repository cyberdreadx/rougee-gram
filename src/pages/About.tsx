import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  KeyRound,
  Link2,
  Image as ImageIcon,
  Globe,
  Coins,
  Lock,
  ShieldCheck,
  BadgeCheck,
  Sparkles,
  ChevronDown,
  ChevronRight,
  type LucideIcon,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";
import Logo from "@/components/Logo";
import { useAuth } from "@/store/auth";
import { DMS_FEATURE } from "@/lib/features";
import { applyPending, BUILD, useUpdateReady } from "@/lib/appUpdate";
import { resetTips } from "@/components/CoachMarks";
import { replayTutorial } from "@/components/Tutorial";

/**
 * "How RouGee works": a plain-language explainer of the moving parts (keys,
 * RougeChain, media, Nostr, XRGE, DMs, safety). Public route (/about) so it can
 * be linked from the signup screen, the App Store listing and Settings.
 */

function Section({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <section className="rounded-3xl bg-white/[0.04] p-5">
      <div className="mb-2 flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rouge-600/15 text-rouge-400">
          <Icon className="h-5 w-5" />
        </span>
        <h2 className="text-[17px] font-semibold text-white">{title}</h2>
      </div>
      <div className="space-y-2 text-[15px] leading-relaxed text-white/80">{children}</div>
    </section>
  );
}

function Faq({ q, children }: { q: string; children: ReactNode }) {
  return (
    <details className="group border-b border-white/[0.06] py-3 last:border-0">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[15px] font-medium text-white">
        {q}
        <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-2 text-sm leading-relaxed text-white/75">{children}</div>
    </details>
  );
}

/** You → key → signed post → RougeChain → everyone (+ Nostr). */
function Flow() {
  const steps: [string, string][] = [
    ["You", "write a post"],
    ["Your key", "signs it"],
    ["RougeChain", "keeps it"],
    ["Everyone", "and Nostr"],
  ];
  return (
    <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] items-center gap-1">
      {steps.map(([label, sub], i) => (
        <Fragment key={label}>
          {i > 0 && <ChevronRight className="h-3.5 w-3.5 text-ink-muted" />}
          <div className="flex h-full min-w-0 flex-col items-center justify-center rounded-2xl bg-white/[0.06] px-1 py-3 text-center">
            <div className="text-[13px] font-semibold leading-tight text-white">{label}</div>
            <div className="mt-1 text-[11px] leading-tight text-ink-muted">{sub}</div>
          </div>
        </Fragment>
      ))}
    </div>
  );
}

export default function About() {
  const navigate = useNavigate();
  const signedIn = useAuth().status === "ready";
  const updateReady = useUpdateReady();
  return (
    <div className="min-h-screen bg-black text-white">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b border-white/[0.06] bg-black/70 px-3 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur backdrop-saturate-[1.8]">
        <button
          className="btn-ghost h-9 w-9 p-0"
          aria-label="Back"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/"))}
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="text-base font-semibold">How RouGee works</h1>
      </header>

      <div className="mx-auto max-w-2xl space-y-4 px-4 pb-24 pt-6">
        <div className="flex flex-col items-center px-2 pb-2 text-center">
          <Logo size={44} />
          <h2 className="mt-4 text-[28px] font-bold leading-tight">Photos and an identity that are yours.</h2>
          <p className="mt-2 text-[15px] leading-relaxed text-white/75">
            RouGee looks like the photo apps you know: a feed, stories, reels, likes and comments.
            Underneath, your account is a key you hold and your posts live on a public
            blockchain, so no one can quietly take them away from you.
          </p>
        </div>

        <div className="rounded-3xl bg-white/[0.04] p-4">
          <Flow />
        </div>

        <Section icon={KeyRound} title="Your account is a key">
          <p>
            There's no email, phone number or real name. When you create an account, RouGee makes a
            cryptographic key pair on your device. Your public key is your identity; your private
            key signs everything you do.
          </p>
          <p>
            Your <strong className="text-white">recovery phrase</strong> (24 words) is the key in
            human form. It's the only way to get your account back on a new device, and nobody,
            including us, can reset it. Write it down and keep it private.
          </p>
          <p>
            Your <strong className="text-white">password</strong> only unlocks the key on this
            device. It never leaves it.
          </p>
        </Section>

        <Section icon={Link2} title="Posts live on RougeChain">
          <p>
            Posts, comments, likes and follows are signed by your key and recorded on RougeChain, a
            public blockchain. Anyone can verify you wrote them, and they can't be edited or
            forged by someone else.
          </p>
          <p>
            RougeChain uses <strong className="text-white">post-quantum signatures</strong>{" "}
            (ML-DSA), designed to stay secure even against future quantum computers.
          </p>
          <p>
            Because the chain is public and permanent, deleting a post removes it from RouGee, but
            copies can remain on the network. Post as if it's forever.
          </p>
        </Section>

        <Section icon={ImageIcon} title="Photos, video and stories">
          <p>
            Photos and videos are stored on RouGee's media servers (Cloudflare) and delivered at the
            right size for your screen. The post on chain points to them.
          </p>
          <p>
            Stories disappear after 24 hours. Reels can use tracks from the RouGee music library,
            and you can tag people in stories with stickers.
          </p>
        </Section>

        <Section icon={Globe} title="Connected to Nostr">
          <p>
            Nostr is an open social network that many apps share. RouGee can mirror your posts to
            Nostr (you can switch this off when posting), and Discover mixes in Nostr posts so
            there's always something to see.
          </p>
          <p>
            Likes and replies from Nostr apps show up on your RouGee posts. Your Nostr identity is
            set up for you in Settings.
          </p>
        </Section>

        <Section icon={Coins} title="XRGE, fees and tips">
          <p>
            XRGE is RougeChain's token. Each action on chain costs a tiny fee in XRGE, and new
            accounts get a free starter balance automatically, so you don't have to buy anything
            to post.
          </p>
          <p>
            You can <strong className="text-white">tip</strong> creators XRGE from the coin button
            on any post. Tips go straight to the creator's wallet. If a reel uses a library track,
            15% of the tip goes to the track's artist.
          </p>
        </Section>

        {DMS_FEATURE && (
        <Section icon={Lock} title="Private messages">
          <p>
            DMs are end-to-end encrypted on your device with post-quantum encryption (ML-KEM-768).
            The network stores only scrambled data; only the people in the conversation can read
            it. Messages from people you don't follow land in Requests first.
          </p>
        </Section>
        )}

        <Section icon={ShieldCheck} title="Safety and moderation">
          <p>
            Decentralized doesn't mean anything goes. Everyone agrees to our{" "}
            <Link to="/terms" className="text-rouge-400 underline">
              Terms of Use
            </Link>
            , which have zero tolerance for objectionable content and abuse.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong className="text-white">Report</strong> any post, comment or account. We review
              reports within 24 hours and remove content and accounts that break the rules from
              RouGee for everyone.
            </li>
            <li>
              <strong className="text-white">Block</strong> anyone to hide all of their posts,
              comments and stories from you instantly. Manage blocks in Settings → Safety.
            </li>
            <li>Obvious spam replies are filtered automatically.</li>
          </ul>
        </Section>

        <Section icon={BadgeCheck} title="Verified badges">
          <p>
            The gradient check in Settings → Verification shows an account holds at least 50,000
            XRGE and proved it controls its wallet, with a code sent to its mail in Qwalla. It's about commitment, not fame.
          </p>
        </Section>

        <section className="rounded-3xl bg-white/[0.04] px-5 py-2">
          <h2 className="pb-1 pt-3 text-[17px] font-semibold">Questions</h2>
          <Faq q="What if I lose my phone?">
            Install RouGee on the new device, choose "I already have a recovery phrase" and enter your 24
            words. Everything comes back, because it lives on chain, not on the phone.
          </Faq>
          <Faq q="What if I lose my recovery phrase?">
            If you're still signed in, open Settings and back it up now. If you lose both the
            phrase and every device, the account can't be recovered. No one holds a copy.
          </Faq>
          <Faq q="Do I need crypto to use RouGee?">
            No. New accounts get a free starter balance that covers posting. Tipping is optional.
          </Faq>
          <Faq q="Who can see my posts?">
            Everyone. Posts are public on RougeChain, and mirrored posts are public on Nostr. Don't
            post anything you want to keep private; use DMs for that.
          </Faq>
          <Faq q="Can RouGee ban me?">
            We can remove content and accounts from the RouGee app for breaking the Terms. Your key
            and what's already on the public chain stay yours.
          </Faq>
          <Faq q="Who makes RouGee?">
            RougeChain Technologies LLC. See the{" "}
            <Link to="/privacy" className="text-rouge-400 underline">
              Privacy Policy
            </Link>{" "}
            for what we collect (very little).
          </Faq>
        </section>

        <Link to="/help" className="btn-soft w-full py-3">
          More questions? Open the Help center
        </Link>

        {signedIn && (
        <div className="flex flex-col gap-2 pt-2">
          <button
            className="btn-soft w-full py-3"
            onClick={() => {
              replayTutorial();
              navigate("/");
            }}
          >
            <Sparkles className="h-4 w-4" /> Replay the intro
          </button>
          <button
            className="btn-soft w-full py-3"
            onClick={() => {
              resetTips();
              navigate("/");
            }}
          >
            Show tips again
          </button>
        </div>
        )}
        {updateReady && (
          <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.06] p-4" data-testid="update-ready">
            <p className="text-sm text-white/80">A new version is ready.</p>
            <button className="btn-primary shrink-0 px-4 py-2 text-sm" onClick={() => void applyPending()}>
              Update now
            </button>
          </div>
        )}
        {BUILD.time > 0 && (
          <p className="pt-2 text-center text-xs text-ink-muted" data-testid="app-version">
            Version {new Date(BUILD.time * 1000).toLocaleDateString(undefined, { dateStyle: "medium" })} ({BUILD.commit})
          </p>
        )}
      </div>
    </div>
  );
}
