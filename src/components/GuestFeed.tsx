import { useEffect, useState } from "react";
import { setReelViewerEnabled } from "@/lib/reelViewer";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ChevronLeft, Heart, MessageCircle, UserPlus } from "lucide-react";
import type { SocialPost } from "@rougechain/sdk";
import { rc } from "@/lib/rouge";
import { getConfig } from "@/lib/config";
import { decodeBody, isAdPost } from "@/lib/envelope";
import { isGatedRef } from "@/lib/subs";
import { captionLooksMature, postedMature } from "@/hooks/useMature";
import FeedList from "./FeedList";
import Logo from "./Logo";
import Modal from "./Modal";

// The peek is the FIRST thing a signed-out newcomer sees, so the uncurated
// fallback skips captions with obvious NSFW/slur terms. A coarse net, not
// moderation — VITE_PEEK_ACCOUNTS (a curated allowlist) is the real control.
const UNSAFE = /\b(porn|xxx|nsfw|nude|nudes|onlyfans|fuck|shit|cunt|nigg|fag|rape|cum)\b/i;

function safeForPeek(p: SocialPost, trusted: boolean): boolean {
  if (p.reply_to_id || isAdPost(p) || postedMature(p) || captionLooksMature(p)) return false;
  const d = decodeBody(p.body);
  const data = ("data" in d ? d.data : { text: d.kind === "text" ? d.text : "" }) as
    | { cid?: string; cap?: string; items?: { cid?: string }[]; text?: string }
    | undefined;
  const cid = data?.cid ?? data?.items?.[0]?.cid;
  if (cid && isGatedRef(cid)) return false;
  if (!trusted && UNSAFE.test(`${data?.cap ?? ""} ${data?.text ?? ""} ${p.body.slice(0, 400)}`)) return false;
  return true;
}

/**
 * "Take a peek": the real feed — the same post cards, photos, videos, music
 * and text cards members see — read-only for signed-out visitors. Any action
 * (like, comment, follow, profile…) opens a "join to do that" sheet instead.
 */
export default function GuestFeed({
  onBack,
  onJoin,
  onLogin,
}: {
  onBack: () => void;
  onJoin: () => void;
  onLogin: () => void;
}) {
  const { t } = useTranslation();
  const [asked, setAsked] = useState(false);
  // No full-screen viewer here — a tap on a video shows its scrub bar.
  useEffect(() => {
    setReelViewerEnabled(false);
    return () => setReelViewerEnabled(true);
  }, []);
  const accounts = getConfig().peekAccounts;
  const curated = accounts.length > 0;

  const { data, isLoading, isError } = useQuery({
    queryKey: ["guest-feed", curated ? accounts : "global"],
    staleTime: 60_000,
    queryFn: async (): Promise<SocialPost[]> => {
      if (curated) {
        const pages = await Promise.all(
          accounts.map((pk) =>
            rc()
              .social.getUserPosts(pk, 12, 0)
              .then((r: { posts?: SocialPost[] }) => r.posts ?? [])
              .catch(() => [] as SocialPost[]),
          ),
        );
        return pages
          .flat()
          .filter((p) => safeForPeek(p, true))
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      }
      const posts = await rc().social.getGlobalTimeline(50, 0);
      return (posts ?? []).filter((p) => safeForPeek(p, false));
    },
  });

  // Read-only: every button/link in the feed asks you to join instead.
  const intercept = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest("button, a, [role=button]");
    if (!el || el.closest("[data-guest-ok]")) return;
    e.preventDefault();
    e.stopPropagation();
    setAsked(true);
  };

  return (
    <div className="min-h-screen bg-ink">
      <header className="fade-bar sticky top-0 z-30 flex h-[var(--top-bar-h)] items-center gap-2 pl-2 pr-3 pt-[var(--safe-top)]">
        <button onClick={onBack} className="liquid-btn" aria-label={t("common.back", "Back")}>
          <ChevronLeft className="h-5 w-5" />
        </button>
        <Logo size={26} withWordmark />
        <button onClick={onLogin} className="ml-auto text-sm font-semibold text-white/80 hover:text-white">
          {t("onboarding.logIn", "Log in")}
        </button>
      </header>

      <div className="mx-auto w-full max-w-[620px] pb-[calc(var(--safe-bottom)+7rem)]" onClickCapture={intercept}>
        <FeedList posts={data} isLoading={isLoading} isError={isError} />
      </div>

      {/* Floating join bar (same glass as the app's nav) */}
      <div className="fixed inset-x-0 bottom-0 z-30 px-4 pb-[max(var(--safe-bottom),0.75rem)]">
        <div className="liquid mx-auto flex max-w-[620px] items-center gap-3 rounded-full p-2 pl-5 animate-slide-up">
          <p className="min-w-0 flex-1 truncate text-sm font-medium">
            {t("onboarding.guestBar", "You're peeking at RouGee")}
          </p>
          <button className="btn-primary shrink-0 rounded-full px-5 py-2.5" onClick={onJoin}>
            {t("onboarding.join", "Join")}
          </button>
        </div>
      </div>

      {asked && (
        <Modal onClose={() => setAsked(false)}>
          <div className="space-y-4 pt-4 text-center">
            <div className="mx-auto flex w-fit gap-2 text-rouge-400">
              <Heart className="h-6 w-6" />
              <MessageCircle className="h-6 w-6" />
              <UserPlus className="h-6 w-6" />
            </div>
            <h3 className="text-xl font-bold">{t("onboarding.joinTitle", "Join RouGee to jump in")}</h3>
            <p className="text-sm text-ink-muted">
              {t("onboarding.joinBody", "Like, comment, follow and post. Your account is yours — no email, no phone number.")}
            </p>
            <button className="btn-primary w-full py-3" onClick={onJoin}>
              {t("onboarding.createAccount")}
            </button>
            <button className="btn-ghost w-full" onClick={onLogin}>
              {t("onboarding.havePhrase")}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
