import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ChevronDown,
  Cloud,
  Coins,
  Compass,
  Image as ImageIcon,
  KeyRound,
  LifeBuoy,
  Mail,
  MessageCircle,
  Search,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import Logo from "@/components/Logo";
import { SUPPORT_EMAIL } from "./Legal";

/**
 * Help center (/help): task-by-task answers, searchable. Public, like /about,
 * so it can be linked from the App Store listing and opened signed out.
 * /about explains how RouGee works; this page says how to do things.
 */

interface Article {
  q: string;
  /** Extra words people might search for. */
  keys?: string;
  a: ReactNode;
}
interface Topic {
  id: string;
  title: string;
  icon: LucideIcon;
  articles: Article[];
}

const L = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="text-rouge-400 underline">
    {children}
  </Link>
);

const Steps = ({ children }: { children: ReactNode }) => (
  <ol className="ml-5 list-decimal space-y-1">{children}</ol>
);

const TOPICS: Topic[] = [
  {
    id: "start",
    title: "Getting started",
    icon: KeyRound,
    articles: [
      {
        q: "How do I create an account?",
        keys: "sign up register new",
        a: (
          <>
            <Steps>
              <li>Open RouGee and tap Create new account.</li>
              <li>Set a password. It encrypts your key on this device and can't be reset, so remember it.</li>
              <li>
                Write down your 24-word recovery phrase and keep it offline. It's the only way back into your
                account on another device.
              </li>
            </Steps>
            <p className="mt-2">
              You also get a Nostr identity and a Bluesky account (@name.rougee.app) automatically, so your posts
              can reach people on those networks too.
            </p>
          </>
        ),
      },
      {
        q: "How do I sign in on a new phone or computer?",
        keys: "login restore import device recovery phrase",
        a: (
          <Steps>
            <li>Tap I already have a recovery phrase.</li>
            <li>Enter your 24 words, separated by spaces.</li>
            <li>Set a password for this device.</li>
          </Steps>
        ),
      },
      {
        q: "Where do I find my recovery phrase?",
        keys: "backup seed words",
        a: (
          <p>
            Settings → Account → Recovery phrase. Tap it to reveal the words, and check nobody can see your screen.
            Anyone with these words controls your account, and RouGee staff will never ask for them.
          </p>
        ),
      },
      {
        q: "I forgot my password",
        keys: "reset lost password",
        a: (
          <p>
            Your password only unlocks the key stored on this device, so it can't be reset. Remove the account
            from this device (Settings → Session → Remove account from this device), then sign in again with your
            recovery phrase and choose a new password. Your posts and followers stay; they're tied to your key,
            not the password.
          </p>
        ),
      },
      {
        q: "How do I claim a @username?",
        keys: "handle name",
        a: (
          <p>
            Settings → Username, or the Claim your @username card on Home. Your username also becomes your Bluesky
            handle, @username.rougee.app.
          </p>
        ),
      },
      {
        q: "How do I change my name, bio or photo?",
        keys: "edit profile avatar picture",
        a: <p>Open your profile and tap Edit profile. Changes are copied to your Nostr and Bluesky profiles.</p>,
      },
    ],
  },
  {
    id: "posting",
    title: "Posting",
    icon: ImageIcon,
    articles: [
      {
        q: "How do I post a photo, video or text?",
        keys: "create upload carousel",
        a: (
          <p>
            Tap + and pick photos or a video. Several photos become a swipeable carousel. For words only, choose
            Text to make a text card. Add a caption, location or music, then Share.
          </p>
        ),
      },
      {
        q: "How do I post a reel?",
        keys: "video vertical",
        a: (
          <p>
            Tap + and choose Reel, then pick a video. Vertical videos work best, and reels can be up to 90 seconds.
            Reels show up in the Reels tab for everyone.
          </p>
        ),
      },
      {
        q: "How do stories and highlights work?",
        keys: "story 24 hours highlight",
        a: (
          <p>
            Tap Your story at the top of Home to add a photo or video. Stories disappear from the tray after 24
            hours. Save one to a highlight to keep it on your profile. To share someone's post or reel, tap ••• on it,
            then Add to your story.
          </p>
        ),
      },
      {
        q: "Can my posts also go to Bluesky?",
        keys: "cross post share mirror",
        a: (
          <p>
            Yes. Turn on Also post to Bluesky in the composer and your post is shared from your Bluesky account at
            the same time. RouGee remembers your choice for next time.
          </p>
        ),
      },
      {
        q: "Can I delete a post?",
        keys: "remove delete",
        a: (
          <p>
            Use the ••• menu on your post and tap Delete post. It disappears from RouGee, but posts on a public
            blockchain or already shared to Nostr or Bluesky may stay visible elsewhere, so think before you post.
          </p>
        ),
      },
    ],
  },
  {
    id: "feeds",
    title: "Feeds, Reels and search",
    icon: Compass,
    articles: [
      {
        q: "What's the difference between Discover and Following?",
        keys: "home feed tabs",
        a: (
          <p>
            Discover shows popular posts from RouGee, Nostr and Bluesky, ranked by what's getting likes and
            replies. Following shows only people you follow on any of the three, newest first. Tap + next to the
            tabs to build your own custom feed.
          </p>
        ),
      },
      {
        q: "How do Reels work?",
        keys: "for you swipe",
        a: (
          <p>
            Swipe up for the next video. For you mixes trending reels from RouGee, Nostr and Bluesky; Following
            shows reels from people you follow. Double-tap to like, hold to pause, tap the speaker to unmute.
          </p>
        ),
      },
      {
        q: "How do I save posts and reels?",
        keys: "bookmark collection folder save later",
        a: (
          <p>
            Tap the bookmark. To sort it into a collection, tap Add to collection, or tap the bookmark again later.
            Find everything on your profile, under the bookmark tab. Saved posts and collections are private and stay
            on this phone, except that saved Nostr posts are also added to your public Nostr bookmarks.
          </p>
        ),
      },
      {
        q: "How do I search?",
        keys: "explore find people hashtag",
        a: (
          <p>
            Open Explore and type. Top and Latest find posts, People finds accounts on RouGee, Bluesky and Nostr,
            and Tags shows hashtags. Start with @ to search people, or # for a hashtag.
          </p>
        ),
      },
    ],
  },
  {
    id: "networks",
    title: "Bluesky and Nostr",
    icon: Cloud,
    articles: [
      {
        q: "What is my Bluesky account?",
        keys: "bsky atproto handle",
        a: (
          <p>
            Every RouGee account gets a real Bluesky account, @name.rougee.app, hosted on RouGee's own Bluesky
            server. Your likes, replies, reposts and follows on Bluesky posts go out from it, and people on
            Bluesky can follow you back. See it in Settings → Bluesky.
          </p>
        ),
      },
      {
        q: "Can I use my existing Bluesky account instead?",
        keys: "connect app password",
        a: (
          <Steps>
            <li>On bsky.app, go to Settings → Privacy and security → App passwords and create one.</li>
            <li>In RouGee, open Settings → Bluesky and connect with your handle and that app password.</li>
          </Steps>
        ),
      },
      {
        q: "Can I turn Bluesky off?",
        keys: "disconnect disable",
        a: <p>Yes: Settings → Bluesky → Disconnect. You can turn it back on from the same place.</p>,
      },
      {
        q: "What is my Nostr identity?",
        keys: "npub key relays",
        a: (
          <p>
            Nostr is an open network of relays. RouGee gives you a Nostr key so you can like, reply to and follow
            Nostr posts, and your profile is published there too. See Settings → Your Nostr identity.
          </p>
        ),
      },
    ],
  },
  {
    id: "messages",
    title: "Messages",
    icon: MessageCircle,
    articles: [
      {
        q: "Are my messages private?",
        keys: "dm encrypted encryption",
        a: (
          <p>
            Yes. RouGee messages are end-to-end encrypted on your device with post-quantum encryption, so only the
            people in the chat can read them. Not even RouGee can.
          </p>
        ),
      },
      {
        q: "Why can't someone message me, or why is a message waiting?",
        keys: "request inbox",
        a: (
          <p>
            Messages from people you don't follow wait in Requests until you accept them. To start a chat, the
            other person must have opened Messages at least once.
          </p>
        ),
      },
      {
        q: "Can I message people on Bluesky or Nostr?",
        keys: "dm cross network npub nip-17 bluesky chat handle",
        a: (
          <p>
            Nostr, yes. Open a Nostr profile and tap Message, or tap the pencil in Messages and paste their npub or
            name@domain address. Nostr chats are encrypted (NIP-17) and show a Nostr badge. People on Nostr can
            message you from apps like Damus, Primal or Amethyst; a first message from someone you don&apos;t follow
            waits in Requests. Bluesky too: paste a handle like name.bsky.social. Bluesky chats go through
            Bluesky&apos;s servers and aren&apos;t end-to-end encrypted, so they&apos;re marked that way. If you
            connected Bluesky with an app password, it needs &quot;Allow access to your direct messages&quot;
            ticked.
          </p>
        ),
      },
    ],
  },
  {
    id: "xrge",
    title: "XRGE, tips and ads",
    icon: Coins,
    articles: [
      {
        q: "What is XRGE?",
        keys: "token coin balance crypto",
        a: (
          <p>
            XRGE is RougeChain's currency. You need a little for network fees on some actions, and you can send it
            as tips. You don't need to buy anything to start using RouGee.
          </p>
        ),
      },
      {
        q: "How do I tip a creator?",
        keys: "send pay",
        a: (
          <p>
            Tap Tip on a post, choose an amount and send. It's a direct on-chain transfer: the creator
            gets it all, minus the network fee.
          </p>
        ),
      },
      {
        q: "How do boosts and ad rewards work?",
        keys: "promote boost earn",
        a: (
          <p>
            Boost a post from its ••• menu to promote it across RouGee. Most of what you spend becomes a reward
            pool: people who view boosted posts earn XRGE. Track yours in Settings → Ad rewards and Your ads.
          </p>
        ),
      },
    ],
  },
  {
    id: "safety",
    title: "Safety and privacy",
    icon: ShieldCheck,
    articles: [
      {
        q: "Can people check that a post is really mine?",
        keys: "proof signature verify signed chain info authentic",
        a: (
          <p>
            Yes. Every post is signed with your key. Open the ••• menu on a post and tap Post info: your device checks
            the signature itself. For posts from before signatures were saved, tap Sign my older posts there.
            Posts are kept by the RougeChain node, not in blocks.
          </p>
        ),
      },
      {
        q: "How do I block or report someone?",
        keys: "abuse harassment spam mute",
        a: (
          <p>
            Use the ••• menu on a post or profile. Blocking hides their posts, comments, stories and messages
            from you. Reports go to RouGee's moderators, or to Bluesky's for Bluesky posts. See and undo blocks in
            Settings → Safety &amp; help.
          </p>
        ),
      },
      {
        q: "How do I hide or show sensitive content?",
        keys: "nsfw adult mature blur 18 mark",
        a: (
          <p>
            Mature posts are blurred by default; tap one to view it. When you post something mature, turn on Mature
            (18+); for a post you already shared, use its ••• menu. If someone else's isn't marked, report it. To see it unblurred, change Settings → Sensitive
            content. Content that breaks our <L to="/terms">Terms</L> is removed whatever this setting says.
          </p>
        ),
      },
      {
        q: "How do I get a verified badge?",
        keys: "verification check mark",
        a: (
          <p>
            Settings → Verification has the steps. You need to hold 50,000 XRGE and have this account in Qwalla, the
            RougeChain wallet app: your code arrives in its Mail. Enter the code in RouGee within 15 minutes and the
            check appears next to your name.
          </p>
        ),
      },
      {
        q: "How do I sign out or remove my account from this phone?",
        keys: "logout lock delete",
        a: (
          <p>
            Settings → Session. Lock account signs you out but keeps the encrypted key here. Remove account from
            this device deletes the key from this device; you'll need your recovery phrase to sign in again.
          </p>
        ),
      },
    ],
  },
];

const textOf = (node: ReactNode): string => {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node === "object" && "props" in node) return textOf((node as { props: { children?: ReactNode } }).props.children);
  return "";
};

function Item({ article, open }: { article: Article; open?: boolean }) {
  return (
    <details open={open} className="group border-b border-white/[0.06] py-3 last:border-0">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[15px] font-medium text-white">
        {article.q}
        <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-2 text-sm leading-relaxed text-white/75">{article.a}</div>
    </details>
  );
}

export default function Help() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);

  const results = useMemo(() => {
    if (!words.length) return null;
    const out: { topic: Topic; article: Article }[] = [];
    for (const topic of TOPICS)
      for (const article of topic.articles) {
        const hay = `${article.q} ${article.keys ?? ""} ${textOf(article.a)} ${topic.title}`.toLowerCase();
        if (words.every((w) => hay.includes(w))) out.push({ topic, article });
      }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <div className="min-h-screen bg-ink pb-16 text-white">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/[0.06] bg-black/60 px-4 pb-3 pt-[calc(var(--safe-top)+0.75rem)] backdrop-blur">
        <button
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/"))}
          aria-label="Back"
          className="text-white/80 hover:text-white"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="text-base font-semibold">Help center</h1>
      </header>

      <main className="mx-auto max-w-[620px] space-y-5 px-4 pt-5">
        <div className="flex items-center gap-3">
          <Logo size={36} />
          <div>
            <h2 className="text-[24px] font-bold leading-tight">How can we help?</h2>
            <p className="text-sm text-ink-muted">
              New here? Start with <L to="/about">How RouGee works</L>.
            </p>
          </div>
        </div>

        <label className="flex items-center gap-2 rounded-2xl bg-white/[0.06] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-ink-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search help, e.g. recovery phrase"
            className="min-w-0 flex-1 bg-transparent text-[15px] placeholder:text-white/40 focus:outline-none"
            aria-label="Search help"
          />
        </label>

        {results ? (
          <section className="rounded-3xl bg-white/[0.04] px-5 py-2">
            {results.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-muted">
                Nothing found for “{q.trim()}”. Try other words, or email us below.
              </p>
            ) : (
              results.map(({ topic, article }) => <Item key={`${topic.id}:${article.q}`} article={article} open />)
            )}
          </section>
        ) : (
          <>
            <nav className="flex flex-wrap gap-2" aria-label="Help topics">
              {TOPICS.map((tp) => (
                <a
                  key={tp.id}
                  href={`#${tp.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(tp.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                  className="rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[13px] font-medium text-white/80 hover:bg-white/[0.12]"
                >
                  {tp.title}
                </a>
              ))}
            </nav>
            {TOPICS.map((tp) => (
              <section key={tp.id} id={tp.id} className="scroll-mt-24 rounded-3xl bg-white/[0.04] px-5 pb-2 pt-5">
                <div className="mb-1 flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rouge-600/15 text-rouge-400">
                    <tp.icon className="h-5 w-5" />
                  </span>
                  <h2 className="text-[17px] font-semibold">{tp.title}</h2>
                </div>
                {tp.articles.map((a) => (
                  <Item key={a.q} article={a} />
                ))}
              </section>
            ))}
          </>
        )}

        <section className="rounded-3xl bg-white/[0.04] p-5">
          <div className="mb-2 flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rouge-600/15 text-rouge-400">
              <LifeBuoy className="h-5 w-5" />
            </span>
            <h2 className="text-[17px] font-semibold">Still stuck?</h2>
          </div>
          <p className="text-sm leading-relaxed text-white/75">
            Email us and a person will get back to you. Never send your recovery phrase or password: we will never
            ask for them.
          </p>
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="btn-primary mt-3 inline-flex items-center gap-2 px-4 py-2.5 text-sm"
          >
            <Mail className="h-4 w-4" /> {SUPPORT_EMAIL}
          </a>
          <p className="mt-3 text-xs text-ink-muted">
            <L to="/terms">Terms of Use</L> · <L to="/privacy">Privacy Policy</L>
          </p>
        </section>
      </main>
    </div>
  );
}
