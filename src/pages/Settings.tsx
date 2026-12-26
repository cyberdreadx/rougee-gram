import { useEffect, useState } from "react";
import { openAccountSwitcher } from "@/lib/accountSwitcher";
import { planBackfill, runBackfill, type BackfillPlan } from "@/lib/nostrBackfill";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  Check,
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  Trash2,
  Coins,
  Globe,
  HardDrive,
  Cloud,
  ShieldCheck,
  RefreshCw,
  KeyRound,
  Lock,
  AtSign,
  Languages,
  ChevronDown,
  Users,
  Compass,
  Bell,
} from "lucide-react";
import type { SocialPost } from "@rougechain/sdk";
import { useAuth } from "@/store/auth";
import { useToast } from "@/components/Toast";
import Modal from "@/components/Modal";
import {
  getConfig,
  updateConfig,
  NETWORKS,
  networkIdForUrl,
  type NetworkId,
} from "@/lib/config";
import { testPinataJwt, testCloudflareWorker, activeBackend, resolveMediaUrl, displayWidth } from "@/lib/media";
import { getMirrorPref } from "@/lib/nostrMirror";
import { BlueskySection, SensitiveContentSection } from "@/components/settings/BlueskySection";
import { ExploreSection } from "@/components/settings/ExploreSection";
import { useMyProfile, useUpdateProfile } from "@/hooks/useProfile";
import { requestFaucet } from "@/lib/rouge";
import { rc } from "@/lib/rouge";
import { changePassword, unlockWallet } from "@/lib/keystore";
import {
  biometricEnabled,
  biometricInfo,
  disableBiometric,
  enableBiometric,
  updateBiometricPassword,
  type BiometricInfo,
} from "@/lib/biometric";
import { clearProfileCache } from "@/lib/profile";
import { clearTaste } from "@/lib/taste";
import { shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";
import { getHomeTab, setHomeTab, type HomeTab } from "@/lib/homeTab";
import { getSigner, npub as toNpub, exportLocalNsec, importLocalKey, getExtension } from "@/lib/nostrAuth";
import { useVerified } from "@/hooks/useVerified";
import VerifiedBadge from "@/components/VerifiedBadge";
import { startVerify, confirmVerify } from "@/lib/verifyApi";
import { VERIFY_MIN_XRGE } from "@/lib/verify";
import { insideQwalla, QWALLA_GET_URL, QWALLA_OPEN_URL } from "@/lib/qwalla";
import { useMyUsername, useReleaseUsername } from "@/hooks/useUsername";
import { ClaimUsernameForm } from "@/components/ClaimUsername";
import {
  useEarnings,
  useClaimEarnings,
  useMyAds,
  usePromoted,
  useAdStats,
  useCampaignAction,
} from "@/hooks/usePromote";
import { promoteEnabled } from "@/lib/promote";
import { Rocket, QrCode, UserPlus } from "lucide-react";
import ProfileQrSheet, { inviteUrl, shareInvite } from "@/components/ProfileQr";
import { LANGUAGES } from "@/i18n";
import BoostModal from "@/components/BoostModal";
import DeleteAccountButton from "@/components/DeleteAccount";
import MediaImage from "@/components/MediaImage";
import { toMediaCells } from "@/components/PhotoGrid";
import { decodeBody } from "@/lib/envelope";
import { Link, useNavigate } from "react-router-dom";
import UserLink from "@/components/UserLink";
import { replayTutorial } from "@/components/Tutorial";
import { resetTips } from "@/components/CoachMarks";
import { useDmGate } from "@/hooks/useMessenger";
import { alertsOn, alertsSupported, setAlertsOn } from "@/lib/alerts";
import FoundingBadge from "@/components/FoundingBadge";
import { useMember, useNameInviter } from "@/hooks/useMembership";
import { getPushState, pushSupported, startPush, type PushState } from "@/lib/push";

/** Operator-only sections (media backend config, network switcher) are hidden
 *  from consumers. They show in local dev, or in any build with
 *  VITE_SHOW_ADVANCED="true". The media backend and network are set at deploy
 *  time (VITE_CF_WORKER_URL / VITE_ROUGE_API), so end users never need them. */
const SHOW_ADVANCED =
  import.meta.env.DEV || import.meta.env.VITE_SHOW_ADVANCED === "true";

export default function Settings() {
  const { wallet, address, balance, publicKey, lock, logout, refreshBalance, isExtensionWallet } =
    useAuth();
  const { toast } = useToast();
  const { t } = useTranslation();

  return (
    <div className="pb-10">
      <header className="px-4 pb-1 pt-2 md:pt-6">
        <h1 className="large-title">{t("settings.title")}</h1>
      </header>

      <div className="space-y-6 p-4">
        <InviteCard />

        <AccountSection
          address={address}
          balance={balance}
          publicKey={publicKey}
          mnemonic={wallet?.mnemonic}
          privateKey={wallet?.privateKey ?? ""}
          onFaucet={async () => {
            if (!wallet) return;
            const ok = await requestFaucet(wallet);
            toast(ok ? "Faucet sent. Balance updating…" : "Faucet request failed", ok ? "success" : "error");
            setTimeout(refreshBalance, 1500);
          }}
          onRefresh={refreshBalance}
        />

        <UsernameSection />

        <LanguageSection />

        <FeedSection />

        <ExploreSection />

        <NostrIdentitySection address={address} />

        <BlueskySection />

        <SecuritySection address={address} isExtensionWallet={isExtensionWallet} />

        <NotificationsSection />

        <SafetySection />

        <SensitiveContentSection />

        <VerifySection publicKey={publicKey} balance={balance} />

        <RewardsSection />

        <MyAdsSection />

        {SHOW_ADVANCED ? (
          <>
            <MediaSection />
            <NetworkSection />
          </>
        ) : (
          <ConsumerNetworkBadge />
        )}

        <DangerSection
          address={address}
          onLock={lock}
          onLogout={() => logout(address)}
        />

        <p className="pt-2 text-center text-xs text-ink-muted">
          {t("settings.tagline")}
        </p>
      </div>
    </div>
  );
}

function UsernameSection() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { data: current, isLoading } = useMyUsername();
  const release = useReleaseUsername();

  function giveUp() {
    if (!current) return;
    release.mutate(current, {
      onSuccess: () => toast("Username released.", "success"),
      onError: (e) => toast(e instanceof Error ? e.message : "Couldn't release it.", "error"),
    });
  }

  return (
    <Section icon={<AtSign className="h-4 w-4" />} title={t("settings.username")}>
      {isLoading ? (
        <div className="flex justify-center py-2">
          <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />
        </div>
      ) : current ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2.5">
            <span className="font-semibold">@{current}</span>
            <span className="text-xs text-emerald-400">Claimed</span>
          </div>
          <p className="text-xs text-ink-muted">
            Your unique handle on RougeChain — separate from your display name, and
            reserved to your key. People can find you at <span className="font-mono">@{current}</span>.
          </p>
          <button
            className="btn-ghost w-full text-xs text-rouge-400"
            disabled={release.isPending}
            onClick={giveUp}
          >
            {release.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Release username"}
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-ink-muted">
            Claim a unique <span className="font-medium text-white">@username</span> — a
            permanent handle bound to your key, separate from your display name. It's how
            people @mention and tag you.
          </p>
          <ClaimUsernameForm />
        </div>
      )}
    </Section>
  );
}

function FeedSection() {
  const [tab, setTab] = useState<HomeTab>(getHomeTab());
  const { publicKey } = useAuth();
  const { toast } = useToast();
  return (
    <Section icon={<Compass className="h-4 w-4" />} title="Home feed">
      <p className="text-sm text-ink-muted">Which tab opens first on Home.</p>
      <div className="relative">
        <select
          className="input w-full appearance-none pr-9"
          value={tab}
          onChange={(e) => {
            const v = e.target.value as HomeTab;
            setTab(v);
            setHomeTab(v);
          }}
          aria-label="Default home feed"
        >
          <option value="discover">Discover</option>
          <option value="following">Following</option>
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
      </div>

      <div className="mt-3 border-t border-ink-border/60 pt-3">
        <p className="text-sm text-ink-muted">
          Discover is personalized from what you like and open — stored only on this
          device. Reset it to start fresh.
        </p>
        <button
          className="btn-soft mt-2 w-full py-2.5 text-sm"
          onClick={() => {
            clearTaste(publicKey);
            toast("Personalization reset", "success");
          }}
        >
          Reset personalization
        </button>
      </div>
    </Section>
  );
}

function NostrIdentitySection({ address }: { address: string }) {
  const [npub, setNpub] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    getSigner(address || "anon")
      .then((s) => active && setNpub(toNpub(s.pubkey)))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [address]);

  return (
    <Section icon={<Globe className="h-4 w-4" />} title="Your Nostr identity">
      <p className="text-sm text-ink-muted">
        Your posts mirror to Nostr under this key. Share your npub so others can find and
        follow you — and so likes, reposts and replies show up in Activity.
      </p>
      {npub ? (
        <CopyRow label="npub" value={npub} />
      ) : (
        <div className="flex justify-center py-2">
          <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />
        </div>
      )}
      <ProfileKeyBackup address={address} />
      <NostrKeyBackup address={address} />
      <PastPostsToNostr address={address} />
    </Section>
  );
}

/**
 * Status of the automatic, encrypted Nostr-key backup in the profile (see
 * nostrVault), with a one-tap backup for profiles saved before it existed.
 */
function ProfileKeyBackup({ address }: { address: string }) {
  const me = useMyProfile();
  const update = useUpdateProfile();
  const { toast } = useToast();
  const [myNostr, setMyNostr] = useState<string | null>(null);
  useEffect(() => {
    getSigner(address || "anon")
      .then((s) => setMyNostr(s.pubkey))
      .catch(() => {});
  }, [address]);
  if (getExtension() || !getMirrorPref() || !me) return null;

  const backedUp = !!me.nostrVault && !!myNostr && me.nostrPubkey === myNostr;
  if (backedUp) {
    return (
      <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-400">
        <ShieldCheck className="h-3.5 w-3.5" /> Nostr key backed up to your profile, encrypted so
        only this account can unlock it. It's restored automatically when you sign in on another
        device.
      </p>
    );
  }
  return (
    <div className="mt-3 space-y-2 border-t border-ink-border/60 pt-3">
      <p className="text-xs text-ink-muted">
        Save an encrypted copy of your Nostr key in your profile, so signing in on any device
        restores it automatically. Only this account can unlock it.
      </p>
      <button
        className="btn-primary w-full py-2.5 text-sm"
        disabled={update.isPending}
        onClick={async () => {
          try {
            await update.mutateAsync({
              name: me.name,
              bio: me.bio,
              avatarRef: me.avatarRef,
              bannerRef: me.bannerRef,
              bannerPos: me.bannerPos,
              links: me.links,
              vfy: me.vfy,
              pins: me.pins,
              subPrice: me.subPrice,
            });
            toast("Nostr key backed up to your profile", "success");
          } catch (e) {
            toast(e instanceof Error ? e.message : "Backup failed", "error");
          }
        }}
      >
        {update.isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : "Back up to my profile"}
      </button>
    </div>
  );
}

/**
 * Back up / restore the account's Nostr key. It's a random key kept only in
 * this browser (not derived from the recovery phrase), so without a backup it's
 * lost when browser data is cleared — along with anything only it can update
 * (custom feeds, the NIP-89 app listing).
 */
function NostrKeyBackup({ address }: { address: string }) {
  const { toast } = useToast();
  const owner = address || "anon";
  const [nsec, setNsec] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [input, setInput] = useState("");
  const viaExtension = !!getExtension();

  if (viaExtension) {
    return (
      <p className="mt-3 text-xs text-ink-muted">
        Signing with your Nostr extension — your key is backed up wherever that extension keeps it.
      </p>
    );
  }

  return (
    <div className="mt-3 space-y-2 border-t border-ink-border/60 pt-3">
      <p className="text-xs text-ink-muted">
        Your Nostr key isn't part of your recovery phrase. The encrypted profile backup restores
        it when you sign in elsewhere; you can also keep your own copy here (for other Nostr
        apps, or as a spare).
      </p>
      {nsec ? (
        <>
          <p className="text-xs font-semibold text-rose-400">
            Secret key — anyone with it can post as you on Nostr. Never share it.
          </p>
          <CopyRow label="nsec (secret)" value={nsec} />
          <button className="btn-soft w-full py-2 text-sm" onClick={() => setNsec(null)}>
            Hide
          </button>
        </>
      ) : (
        <button
          className="btn-soft flex w-full items-center justify-center gap-2 py-2.5 text-sm"
          onClick={() => {
            const k = exportLocalNsec(owner);
            if (k) setNsec(k);
            else toast("No local Nostr key on this device yet", "error");
          }}
        >
          <KeyRound className="h-4 w-4" /> Back up Nostr key
        </button>
      )}

      {restoring ? (
        <div className="space-y-2">
          <input
            className="input w-full font-mono text-xs"
            placeholder="nsec1…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            type="password"
          />
          <p className="text-xs text-ink-muted">
            Replaces this account's Nostr key on this device. Back up the current one first if you
            still need it.
          </p>
          <div className="flex gap-2">
            <button className="btn-soft flex-1 py-2 text-sm" onClick={() => setRestoring(false)}>
              Cancel
            </button>
            <button
              className="btn-primary flex-1 py-2 text-sm"
              disabled={!input.trim()}
              onClick={() => {
                try {
                  importLocalKey(owner, input);
                  toast("Nostr key restored", "success");
                  setTimeout(() => window.location.reload(), 600);
                } catch (e) {
                  toast(e instanceof Error ? e.message : "Invalid key", "error");
                }
              }}
            >
              Restore
            </button>
          </div>
        </div>
      ) : (
        <button
          className="w-full py-1 text-xs text-ink-muted hover:text-white"
          onClick={() => setRestoring(true)}
        >
          Restore a backed-up key
        </button>
      )}
    </div>
  );
}

/** Share posts made before Nostr mirroring existed (dated to the original). */
function PastPostsToNostr({ address }: { address: string }) {
  const { publicKey } = useAuth();
  const me = useMyProfile();
  const { toast } = useToast();
  const owner = address || "anon";
  const [plan, setPlan] = useState<BackfillPlan | null>(null);
  const [phase, setPhase] = useState<"idle" | "checking" | "ready" | "sharing" | "done">("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [shared, setShared] = useState(0);

  if (!getMirrorPref()) return null; // Nostr sharing is off

  const total = plan ? plan.missing.length + plan.relink.length : 0;

  async function check() {
    setPhase("checking");
    try {
      setPlan(await planBackfill(owner, publicKey));
      setPhase("ready");
    } catch {
      toast("Couldn't check your posts — try again", "error");
      setPhase("idle");
    }
  }

  async function share() {
    if (!plan) return;
    setPhase("sharing");
    const picture = me?.avatarRef ? (await resolveMediaUrl(me.avatarRef).catch(() => null)) ?? undefined : undefined;
    const n = await runBackfill(owner, plan, { name: me?.name, picture }, (done, t) =>
      setProgress({ done, total: t }),
    );
    setShared(n);
    setPhase("done");
  }

  return (
    <div className="mt-3 space-y-2 border-t border-ink-border/60 pt-3">
      <p className="text-xs text-ink-muted">
        Posts from before Nostr sharing existed aren't on Nostr. Share them with their original
        dates, so they fill in your history without showing up as new.
      </p>
      {phase === "idle" && (
        <button className="btn-soft w-full py-2.5 text-sm" onClick={check}>
          Check past posts
        </button>
      )}
      {phase === "checking" && (
        <div className="flex items-center justify-center gap-2 py-2 text-sm text-ink-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Checking…
        </div>
      )}
      {phase === "ready" && plan && (
        total === 0 ? (
          <p className="text-sm text-emerald-400">All your posts are already on Nostr.</p>
        ) : (
          <>
            <p className="text-sm">
              {plan.missing.length} post{plan.missing.length === 1 ? "" : "s"} not on Nostr yet
              {plan.relink.length > 0 &&
                `, ${plan.relink.length} to re-share with a link back to Rougee`}
              .
            </p>
            <button className="btn-primary w-full py-2.5 text-sm" onClick={share}>
              Share {total} to Nostr
            </button>
          </>
        )
      )}
      {phase === "sharing" && (
        <div className="flex items-center justify-center gap-2 py-2 text-sm text-ink-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Sharing {progress.done} of {progress.total}…
        </div>
      )}
      {phase === "done" && (
        <p className="text-sm text-emerald-400">
          Shared {shared} of {total} post{total === 1 ? "" : "s"} to Nostr.
        </p>
      )}
    </div>
  );
}

function LanguageSection() {
  const { t, i18n } = useTranslation();
  const current = (i18n.resolvedLanguage || i18n.language || "en").split("-")[0];
  return (
    <Section icon={<Languages className="h-4 w-4" />} title={t("settings.language")}>
      <p className="text-sm text-ink-muted">{t("settings.languageDesc")}</p>
      <div className="relative">
        <select
          className="input w-full appearance-none pr-9"
          value={current}
          onChange={(e) => void i18n.changeLanguage(e.target.value)}
          aria-label={t("settings.language")}
        >
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
      </div>
    </Section>
  );
}

function RewardsSection() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { refreshBalance } = useAuth();
  const { data, isLoading } = useEarnings();
  const claim = useClaimEarnings();
  if (!promoteEnabled()) return null;

  const balance = data?.balance ?? 0;
  const claimMin = data?.claimMin ?? 0;
  const canClaim = balance >= claimMin && claimMin > 0 && !claim.isPending;

  return (
    <Section icon={<Rocket className="h-4 w-4" />} title={t("settings.adRewards")}>
      <p className="text-sm text-ink-muted">
        Earn XRGE for viewing sponsored posts in your feed. Earnings accrue here and
        pay out to your wallet when you claim.
      </p>
      <div className="flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2.5">
        <span className="flex items-center gap-2 text-sm">
          <Coins className="h-4 w-4 text-rouge-400" />
          <span className="font-semibold">
            {isLoading ? "…" : `${balance.toLocaleString(undefined, { maximumFractionDigits: 3 })} XRGE`}
          </span>
        </span>
        <span className="text-xs text-ink-muted">earned</span>
      </div>
      <button
        className="btn-primary w-full py-2.5"
        disabled={!canClaim}
        onClick={() =>
          claim.mutate(undefined, {
            onSuccess: (r) => {
              toast(`Claimed ${(r.claimed ?? 0).toLocaleString()} XRGE 🎉`, "success");
              setTimeout(refreshBalance, 1500);
            },
            onError: (e) => toast(e instanceof Error ? e.message : "Claim failed", "error"),
          })
        }
      >
        {claim.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : balance < claimMin ? (
          `Earn ${claimMin} XRGE to claim`
        ) : (
          "Claim earnings"
        )}
      </button>
    </Section>
  );
}

function MyAdsSection() {
  const { t } = useTranslation();
  const { data: ads, isLoading } = useMyAds();
  const { data: promoted } = usePromoted();
  const [boostId, setBoostId] = useState<string | null>(null);
  if (!promoteEnabled()) return null;

  const activeIds = new Set((promoted ?? []).map((a) => a.postId));
  const list = ads ?? [];

  return (
    <Section icon={<Rocket className="h-4 w-4" />} title={t("settings.yourAds")}>
      <p className="text-sm text-ink-muted">{t("ads.yourAdsDesc")}</p>

      {isLoading ? (
        <div className="flex justify-center py-3">
          <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />
        </div>
      ) : list.length === 0 ? (
        <p className="rounded-xl bg-ink-soft px-3 py-3 text-sm text-ink-muted">
          {t("ads.noAds")}
        </p>
      ) : (
        <ul className="space-y-2">
          {list.map((post) => (
            <AdRow
              key={post.id}
              post={post}
              active={activeIds.has(post.id)}
              onBoost={() => setBoostId(post.id)}
            />
          ))}
        </ul>
      )}

      {boostId && <BoostModal postId={boostId} onClose={() => setBoostId(null)} />}
    </Section>
  );
}

function AdRow({
  post,
  active,
  onBoost,
}: {
  post: SocialPost;
  active: boolean;
  onBoost: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [cell] = toMediaCells([post]);
  const decoded = decodeBody(post.body);
  const cap = "data" in decoded ? (decoded.data as { cap?: string }).cap?.trim() : undefined;
  const { data: stats } = useAdStats(post.id);
  const campaign = useCampaignAction();
  const [confirming, setConfirming] = useState(false);

  const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  const paused = !!stats?.paused;
  const live = active || paused; // a fundable campaign exists (running or paused)

  function run(action: "end" | "pause" | "resume", okMsg: string) {
    campaign.mutate(
      { action, postId: post.id },
      {
        onSuccess: () => {
          toast(okMsg, "success");
          setConfirming(false);
        },
        onError: (e) => toast(e instanceof Error ? e.message : t("ads.actionFailed"), "error"),
      },
    );
  }

  return (
    <li className="rounded-xl bg-ink-soft p-2">
      <div className="flex items-center gap-3">
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-ink">
          {cell?.thumbRef ? (
            <MediaImage refUri={cell.thumbRef} width={displayWidth(130)} alt="" className="h-full w-full object-cover" />
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm">{cap || "Untitled ad"}</div>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs">
            <span
              className={cn(
                "inline-block h-1.5 w-1.5 rounded-full",
                active ? "bg-emerald-400" : paused ? "bg-amber-400" : "bg-ink-muted",
              )}
            />
            <span className={active ? "text-emerald-400" : paused ? "text-amber-400" : "text-ink-muted"}>
              {active ? t("ads.running") : paused ? t("ads.paused") : t("ads.notRunning")}
            </span>
          </div>
        </div>
        <button className="btn-soft shrink-0 px-3 py-1.5 text-sm" onClick={onBoost}>
          {live ? t("ads.addBudget") : t("ads.boost")}
        </button>
      </div>

      {stats && (stats.spend > 0 || stats.impressions > 0) && (
        <div className="mt-2 grid grid-cols-3 gap-y-2 border-t border-ink-border/60 pt-2 text-center text-xs">
          <Stat label={t("ads.spent")} value={fmt(stats.spend)} />
          <Stat label={t("ads.impressions")} value={fmt(stats.impressions)} />
          <Stat label={t("ads.clicks")} value={fmt(stats.clicks)} />
          <Stat label={t("ads.ctr")} value={`${(stats.ctr * 100).toFixed(1)}%`} />
          <Stat label={t("ads.rewarded")} value={fmt(stats.views)} />
          <Stat label={t("ads.poolLeft")} value={fmt(stats.poolBalance)} />
        </div>
      )}

      {live && (
        <div className="mt-2">
          {confirming ? (
            <div className="flex items-center gap-2">
              <span className="flex-1 text-xs text-ink-muted">
                {t("ads.endConfirm", { amount: fmt(stats?.poolBalance ?? 0) })}
              </span>
              <button
                className="btn-soft shrink-0 px-2.5 py-1 text-xs"
                onClick={() => setConfirming(false)}
                disabled={campaign.isPending}
              >
                {t("ads.keep")}
              </button>
              <button
                className="shrink-0 rounded-lg bg-red-500/15 px-2.5 py-1 text-xs font-medium text-red-400 hover:bg-red-500/25 disabled:opacity-50"
                disabled={campaign.isPending}
                onClick={() => run("end", t("ads.endedToast"))}
              >
                {campaign.isPending ? t("ads.ending") : t("ads.endNow")}
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-4">
              {paused ? (
                <button
                  className="text-xs font-medium text-emerald-400 hover:text-emerald-300 disabled:opacity-50"
                  disabled={campaign.isPending}
                  onClick={() => run("resume", t("ads.resumedToast"))}
                >
                  {campaign.isPending ? t("ads.resuming") : t("ads.resume")}
                </button>
              ) : (
                <button
                  className="text-xs font-medium text-ink-muted hover:text-white disabled:opacity-50"
                  disabled={campaign.isPending}
                  onClick={() => run("pause", t("ads.pausedToast"))}
                >
                  {campaign.isPending ? t("ads.pausing") : t("ads.pause")}
                </button>
              )}
              <button
                className="text-xs text-ink-muted hover:text-red-400"
                onClick={() => setConfirming(true)}
              >
                {t("ads.endCampaign")}
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="font-semibold">{value}</div>
      <div className="text-ink-muted">{label}</div>
    </div>
  );
}

/** A code was mailed and is still good, even if the app restarted while its owner
 *  was reading it in Qwalla. */
const CODE_SENT = "rougee:verify-sent:";
const CODE_TTL_MS = 15 * 60_000;
function codePending(publicKey: string): boolean {
  try {
    return Date.now() - Number(localStorage.getItem(CODE_SENT + publicKey.slice(0, 24))) < CODE_TTL_MS;
  } catch {
    return false;
  }
}
function setCodePending(publicKey: string, on: boolean) {
  try {
    if (on) localStorage.setItem(CODE_SENT + publicKey.slice(0, 24), String(Date.now()));
    else localStorage.removeItem(CODE_SENT + publicKey.slice(0, 24));
  } catch {
    /* storage unavailable: they can send another */
  }
}

function VerifyStep({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-rouge-600/30 text-xs font-semibold text-rouge-200">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-2 pt-0.5">
        <div className="text-sm font-semibold">{title}</div>
        {children}
      </div>
    </li>
  );
}

function VerifySection({ publicKey, balance }: { publicKey: string; balance: number }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const client = useQueryClient();
  const verified = useVerified(publicKey || undefined);
  const configured = Boolean(getConfig().verifyWorkerUrl);
  const [step, setStep] = useState<"idle" | "sent">(codePending(publicKey) ? "sent" : "idle");
  const inQwalla = insideQwalla();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const eligible = balance >= VERIFY_MIN_XRGE;

  async function sendCode() {
    setBusy(true);
    try {
      await startVerify(publicKey);
      setStep("sent");
      setCodePending(publicKey, true);
      toast("Code sent. Open Mail in Qwalla to read it.", "success");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't send code.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!/^\d{6}$/.test(code.trim())) return toast("Enter the 6-digit code.", "error");
    setBusy(true);
    try {
      // The attestation is signed AND stored by the Worker (too large for the
      // on-chain profile), so we just confirm and refresh the badge state.
      await confirmVerify(publicKey, code.trim());
      client.invalidateQueries({ queryKey: ["attestation", publicKey] });
      client.invalidateQueries({ queryKey: ["verify-balance", publicKey] });
      toast("You're verified! ✨", "success");
      setCodePending(publicKey, false);
      setStep("idle");
      setCode("");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Verification failed.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section icon={<ShieldCheck className="h-4 w-4" />} title={t("settings.verification")}>
      {verified ? (
        <div className="flex items-center gap-2 text-sm">
          <VerifiedBadge size={20} />
          <span className="font-medium">Your account is verified.</span>
        </div>
      ) : !configured ? (
        <p className="text-sm text-ink-muted">
          Verification isn't available yet. Check back soon.
        </p>
      ) : (
        <>
          <p className="text-sm text-ink-muted">
            Get the gradient check next to your name. Your code arrives in Qwalla, the RougeChain wallet app.
          </p>
          <ol className="space-y-4">
            <VerifyStep n={1} title={`Hold ${VERIFY_MIN_XRGE.toLocaleString()} XRGE`}>
              <div
                className={cn(
                  "rounded-xl px-3 py-2 text-xs",
                  eligible ? "bg-emerald-500/10 text-emerald-300" : "bg-ink-soft text-ink-muted",
                )}
              >
                You hold {balance.toLocaleString()} XRGE.{" "}
                {eligible
                  ? "That's enough."
                  : `You need ${(VERIFY_MIN_XRGE - balance).toLocaleString(undefined, { maximumFractionDigits: 3 })} more.`}
              </div>
              <p className="text-xs text-ink-muted">Your check hides if you drop below this.</p>
            </VerifyStep>

            <VerifyStep n={2} title={inQwalla ? "Use this account in Qwalla" : "Set up Qwalla"}>
              {inQwalla ? (
                <p className="text-xs text-ink-muted">You're in Qwalla now, so this one's done.</p>
              ) : (
                <>
                  <p className="text-xs text-ink-muted">
                    In Qwalla, choose to import with your recovery phrase and enter the phrase for this RouGee account
                    (it's in Settings → Account). Already did? Skip ahead.
                  </p>
                  <a href={QWALLA_GET_URL} target="_blank" rel="noopener noreferrer" className="btn-soft w-full py-2.5">
                    Get Qwalla
                  </a>
                  <p className="text-xs text-ink-muted">
                    Only type your phrase into the Qwalla app. We never ask for it by message or email.
                  </p>
                </>
              )}
            </VerifyStep>

            <VerifyStep n={3} title="Send your code">
              <button
                className={cn(step === "idle" ? "btn-primary" : "btn-soft", "w-full py-2.5")}
                disabled={!eligible || busy}
                onClick={sendCode}
              >
                {busy && step === "idle" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : step === "idle" ? (
                  "Send code to my Qwalla mail"
                ) : (
                  "Send a new code"
                )}
              </button>
            </VerifyStep>

            <VerifyStep n={4} title="Enter it here">
              {step === "idle" ? (
                <p className="text-xs text-ink-muted">
                  Read the code in Qwalla's Mail, then come back and type it in. It lasts 15 minutes.
                </p>
              ) : (
                <>
                  <p className="text-xs text-ink-muted">
                    Open Mail in Qwalla and find "RouGee verification code". It lasts 15 minutes.
                  </p>
                  {QWALLA_OPEN_URL && !inQwalla && (
                    <a href={QWALLA_OPEN_URL} className="btn-soft w-full py-2.5">
                      Open Qwalla
                    </a>
                  )}
                  <input
                    className="input text-center font-mono tracking-[0.4em]"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="______"
                    aria-label="Verification code"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  />
                  <button className="btn-primary w-full py-2.5" disabled={busy || code.length !== 6} onClick={confirm}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm & verify"}
                  </button>
                </>
              )}
            </VerifyStep>
          </ol>
        </>
      )}
    </Section>
  );
}

function Section({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="card overflow-hidden">
      <div className="flex items-center gap-2 border-b border-ink-border px-4 py-3">
        <span className="text-rouge-400">{icon}</span>
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>
      <div className="space-y-3 p-4">{children}</div>
    </section>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="label">{label}</div>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-ink-soft px-3 py-2 font-mono text-xs">
          {value}
        </code>
        <button
          className="btn-soft h-9 w-9 shrink-0 p-0"
          onClick={() => {
            navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

function AccountSection({
  address,
  balance,
  publicKey,
  mnemonic,
  privateKey,
  onFaucet,
  onRefresh,
}: {
  address: string;
  balance: number;
  publicKey: string;
  mnemonic?: string;
  privateKey: string;
  onFaucet: () => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const [revealPhrase, setRevealPhrase] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const [fauceting, setFauceting] = useState(false);
  // The faucet only exists on testnet — never show it on mainnet (where XRGE is
  // real and there's no faucet), which otherwise makes a mainnet user think
  // they're on testnet.
  const isTestnet = networkIdForUrl(getConfig().apiUrl) === "testnet";

  return (
    <Section icon={<ShieldCheck className="h-4 w-4" />} title={t("settings.account")}>
      <CopyRow label="Address" value={address} />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-ink-soft px-3 py-2.5">
        <div className="flex items-center gap-2 text-sm">
          <Coins className="h-4 w-4 text-rouge-400" />
          <span className="font-semibold">
            {balance.toLocaleString(undefined, { maximumFractionDigits: 3 })} XRGE
          </span>
        </div>
        <div className="flex gap-1.5">
          <Link to="/wallet" className="btn-soft flex h-9 items-center px-3 text-xs">
            Open wallet
          </Link>
          <button className="btn-ghost h-9 px-2.5" onClick={onRefresh} title="Refresh">
            <RefreshCw className="h-4 w-4" />
          </button>
          {isTestnet && (
            <button
              className="btn-soft h-9 px-3 text-xs"
              onClick={async () => {
                setFauceting(true);
                await onFaucet();
                setFauceting(false);
              }}
              disabled={fauceting}
            >
              {fauceting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Get testnet XRGE"}
            </button>
          )}
        </div>
      </div>

      {mnemonic && (
        <div>
          <button
            className="flex w-full items-center justify-between rounded-xl bg-ink-soft px-3 py-2.5 text-sm"
            onClick={() => setRevealPhrase((v) => !v)}
          >
            <span>Recovery phrase</span>
            {revealPhrase ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
          {revealPhrase && (
            <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-xl border border-ink-border bg-ink-soft p-3 text-xs min-[380px]:grid-cols-3">
              {mnemonic.split(/\s+/).map((w, i) => (
                <span key={i} className="font-mono">
                  <span className="text-ink-muted">{i + 1}.</span> {w}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div>
        <button
          className="flex w-full items-center justify-between rounded-xl bg-ink-soft px-3 py-2.5 text-sm"
          onClick={() => setShowKeys((v) => !v)}
        >
          <span>Export raw keys</span>
          {showKeys ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
        {showKeys && (
          <div className="mt-2 space-y-2">
            <CopyRow label="Public key" value={publicKey} />
            <CopyRow label="Private key" value={privateKey} />
            <p className="text-xs text-rouge-400">
              Never share your private key or recovery phrase. Anyone with them
              controls this account.
            </p>
          </div>
        )}
      </div>
    </Section>
  );
}

function MediaSection() {
  const { toast } = useToast();
  const cfg = getConfig();
  const [cfUrl, setCfUrl] = useState(cfg.cfWorkerUrl);
  const [cfSecret, setCfSecret] = useState(cfg.cfUploadSecret);
  const [cfStreamOn, setCfStreamOn] = useState(cfg.cfStream);
  const [jwt, setJwt] = useState(cfg.pinataJwt);
  const [gateway, setGateway] = useState(cfg.ipfsGateway);
  const [testing, setTesting] = useState(false);

  const backend = activeBackend();

  async function save() {
    setTesting(true);
    try {
      const url = cfUrl.trim().replace(/\/+$/, "");
      if (url) {
        if (!/^https?:\/\/.+/.test(url)) {
          toast("Enter a valid https Worker URL.", "error");
          return;
        }
        const ok = await testCloudflareWorker(url);
        if (!ok) {
          toast("Couldn't reach that Cloudflare Worker.", "error");
          return;
        }
      }
      if (jwt) {
        const ok = await testPinataJwt(jwt);
        if (!ok) {
          toast("That Pinata JWT didn't authenticate.", "error");
          return;
        }
      }
      updateConfig({
        cfWorkerUrl: url,
        cfUploadSecret: cfSecret.trim(),
        cfStream: cfStreamOn,
        pinataJwt: jwt,
        ipfsGateway: gateway,
      });
      toast(
        url
          ? "Cloudflare R2 enabled 🎉"
          : jwt
            ? "IPFS enabled 🎉"
            : "Using local storage",
        "success",
      );
    } finally {
      setTesting(false);
    }
  }

  const status =
    backend === "cloudflare"
      ? { icon: <Cloud className="h-4 w-4" />, cls: "text-emerald-400", text: "Cloudflare R2 active — images & video stored in your bucket, served fast." }
      : backend === "ipfs"
        ? { icon: <Globe className="h-4 w-4" />, cls: "text-emerald-400", text: "IPFS active — media pinned & portable across devices." }
        : { icon: <HardDrive className="h-4 w-4" />, cls: "text-amber-400", text: "Local mode — media stays in this browser. Add Cloudflare (best for video) or Pinata below." };

  return (
    <Section icon={status.icon} title="Media storage">
      <div className="rounded-xl bg-ink-soft px-3 py-2.5 text-xs">
        <span className={status.cls}>{status.text}</span>
      </div>

      <div className="rounded-xl border border-ink-border p-3">
        <div className="mb-2 flex items-center gap-2 text-sm font-medium">
          <Cloud className="h-4 w-4 text-rouge-400" /> Cloudflare R2
          <span className="rounded bg-rouge-600/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-rouge-400">
            best for video
          </span>
        </div>
        <label className="label">Worker URL</label>
        <input
          className="input font-mono text-xs"
          placeholder="https://rougee-gram-media.<you>.workers.dev"
          value={cfUrl}
          onChange={(e) => setCfUrl(e.target.value)}
          spellCheck={false}
        />
        <label className="label mt-2">Upload secret (optional)</label>
        <input
          className="input font-mono text-xs"
          placeholder="Only if your Worker enforces UPLOAD_SECRET"
          value={cfSecret}
          onChange={(e) => setCfSecret(e.target.value)}
          spellCheck={false}
        />
        <label className="mt-3 flex items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={cfStreamOn}
            onChange={(e) => setCfStreamOn(e.target.checked)}
            className="h-4 w-4 accent-rouge-600"
          />
          <span>
            Use Cloudflare <b>Stream</b> for video
            <span className="block text-[11px] text-ink-muted">
              Adaptive HLS + auto thumbnails. Needs Stream secrets on the Worker.
            </span>
          </span>
        </label>
        <p className="mt-2 text-[11px] text-ink-muted">
          Deploy the Worker in <code>workers/media</code> (see CLOUDFLARE.md), then
          paste its URL here. Takes priority over IPFS.
        </p>
      </div>

      <div className="rounded-xl border border-ink-border p-3">
        <div className="mb-2 flex items-center gap-2 text-sm font-medium">
          <Globe className="h-4 w-4 text-rouge-400" /> IPFS (Pinata)
        </div>
        <label className="label">Pinata JWT</label>
        <textarea
          className="input h-16 resize-none font-mono text-xs"
          placeholder="Paste your Pinata JWT to enable IPFS uploads (optional)"
          value={jwt}
          onChange={(e) => setJwt(e.target.value)}
          spellCheck={false}
        />
        <label className="label mt-2">IPFS gateway</label>
        <input
          className="input font-mono text-xs"
          value={gateway}
          onChange={(e) => setGateway(e.target.value)}
        />
      </div>

      <button className="btn-primary w-full" onClick={save} disabled={testing}>
        {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save storage settings"}
      </button>
    </Section>
  );
}

function NetworkSection() {
  const { toast } = useToast();
  const { refreshBalance } = useAuth();
  const client = useQueryClient();

  const [, bump] = useState(0);
  const cfg = getConfig();
  const [selected, setSelected] = useState<NetworkId>(networkIdForUrl(cfg.apiUrl));
  const [apiUrl, setApiUrl] = useState(cfg.apiUrl);
  const [health, setHealth] = useState<string>("checking…");

  // Re-check node health whenever the applied endpoint changes.
  useEffect(() => {
    let active = true;
    setHealth("checking…");
    rc()
      .getStats()
      .then(
        (s) =>
          active && setHealth(`online · height ${s.network_height ?? s.height}`),
      )
      .catch(() => active && setHealth("unreachable"));
    return () => {
      active = false;
    };
  }, [cfg.apiUrl]);

  function choose(id: NetworkId) {
    setSelected(id);
    if (id !== "custom") setApiUrl(NETWORKS[id].apiUrl);
  }

  const dirty = apiUrl.trim() !== cfg.apiUrl;

  function apply() {
    const url = apiUrl.trim();
    if (!/^https?:\/\/.+/.test(url)) {
      return toast("Enter a valid http(s) API URL.", "error");
    }
    const label = selected === "custom" ? "custom" : selected;
    updateConfig({ apiUrl: url, network: label });
    // Feeds, balances, profiles and resolved addresses are network-specific.
    // Clear the profile module cache FIRST, then reset all queries. resetQueries
    // (unlike clear()) refetches active observers, so the always-mounted profile
    // in the sidebar/right-rail/bottom-nav reloads from the new node instead of
    // showing the previous network's identity until an unrelated re-render.
    clearProfileCache();
    client.resetQueries();
    refreshBalance();
    bump((n) => n + 1); // re-read getConfig() for the applied endpoint
    toast(`Switched to ${label}.`, "success");
  }

  return (
    <Section icon={<Globe className="h-4 w-4" />} title="Network">
      <div>
        <label className="label">Network</label>
        <div className="grid grid-cols-3 gap-1.5">
          {(["testnet", "mainnet", "custom"] as NetworkId[]).map((id) => (
            <button
              key={id}
              onClick={() => choose(id)}
              className={cn(
                "rounded-xl px-3 py-2 text-sm font-medium capitalize transition-colors",
                selected === id
                  ? "bg-rouge-600 text-white"
                  : "bg-ink-soft text-ink-muted hover:text-white",
              )}
            >
              {id === "custom" ? "Custom" : NETWORKS[id as "testnet" | "mainnet"].label}
            </button>
          ))}
        </div>
      </div>

      {selected === "custom" && (
        <div>
          <label className="label">API URL</label>
          <input
            className="input font-mono text-xs"
            value={apiUrl}
            placeholder="https://your-node.example/api"
            onChange={(e) => setApiUrl(e.target.value)}
            spellCheck={false}
          />
        </div>
      )}

      <Row label="Endpoint" value={cfg.apiUrl} mono />
      <Row label="Status" value={health} />

      {dirty && (
        <button className="btn-primary w-full" onClick={apply}>
          Switch network
        </button>
      )}
      <p className="text-xs text-ink-muted">
        Your wallet works on any network — the same key, different chain. Balances
        and posts are per-network. Mainnet has no faucet.
      </p>
    </Section>
  );
}

/** Read-only network indicator for consumers (the switcher is operator-only). */
function ConsumerNetworkBadge() {
  const { t } = useTranslation();
  const cfg = getConfig();
  const [health, setHealth] = useState<"online" | "offline" | "checking">("checking");
  useEffect(() => {
    let active = true;
    rc()
      .getStats()
      .then(() => active && setHealth("online"))
      .catch(() => active && setHealth("offline"));
    return () => {
      active = false;
    };
  }, []);
  const label = cfg.network
    ? cfg.network.charAt(0).toUpperCase() + cfg.network.slice(1)
    : "RougeChain";
  return (
    <Section icon={<Globe className="h-4 w-4" />} title={t("settings.network")}>
      <div className="flex items-center justify-between text-sm">
        <span className="text-ink-muted">Connected to</span>
        <span className="flex items-center gap-2 font-medium">
          <span
            className={cn(
              "h-2 w-2 rounded-full",
              health === "online"
                ? "bg-emerald-400"
                : health === "offline"
                  ? "bg-rouge-500"
                  : "bg-ink-muted",
            )}
          />
          {label}
        </span>
      </div>
    </Section>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span className="text-ink-muted">{label}</span>
      <span className={mono ? "truncate font-mono text-xs" : "truncate"}>{value}</span>
    </div>
  );
}

function SecuritySection({
  address,
  isExtensionWallet,
}: {
  address: string;
  isExtensionWallet: boolean;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  // Provider wallets (Qwalla / RougeChain extension) keep the key themselves —
  // there's no local password for RouGee to change. Say so rather than hiding it.
  if (isExtensionWallet) {
    return (
      <Section icon={<KeyRound className="h-4 w-4" />} title={t("settings.security")}>
        <p className="text-xs text-ink-muted">
          Your key is managed by your connected wallet (Qwalla or the RougeChain
          extension). Change your password or biometrics there — RouGee never
          stores your key on this device.
        </p>
      </Section>
    );
  }

  function reset() {
    setCur("");
    setNext("");
    setConfirm("");
    setShow(false);
  }

  async function submit() {
    if (next.length < 8) return toast("New password must be at least 8 characters.", "error");
    if (next !== confirm) return toast("New passwords don't match.", "error");
    if (next === cur) return toast("New password matches the current one.", "error");
    setBusy(true);
    try {
      await changePassword(address, cur, next);
      await updateBiometricPassword(address, next);
      toast("Password changed 🔒", "success");
      reset();
      setOpen(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      toast(/not found/i.test(msg) ? "Wallet not found on this device." : "Current password is incorrect.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section icon={<KeyRound className="h-4 w-4" />} title={t("settings.security")}>
      <BiometricToggle address={address} />
      <button className="btn-soft w-full" onClick={() => setOpen(true)}>
        <Lock className="h-4 w-4" /> Change password
      </button>
      <p className="text-xs text-ink-muted">
        Re-encrypts your account key under a new password on this device. Your
        recovery phrase is unchanged.
      </p>

      {open && (
        <Modal
          onClose={busy ? () => {} : () => setOpen(false)}
          title="Change password"
        >
          <div className="space-y-2">
            <div className="relative">
              <input
                className="input pr-10"
                type={show ? "text" : "password"}
                placeholder="Current password"
                value={cur}
                onChange={(e) => setCur(e.target.value)}
                autoFocus
                disabled={busy}
              />
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-ink-muted"
                aria-label={show ? "Hide" : "Show"}
              >
                {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <input
              className="input"
              type={show ? "text" : "password"}
              placeholder="New password (min 8 chars)"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              disabled={busy}
            />
            <input
              className="input"
              type={show ? "text" : "password"}
              placeholder="Confirm new password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              disabled={busy}
            />
          </div>
          <button
            className="btn-primary mt-4 w-full py-3"
            onClick={submit}
            disabled={busy || !cur || !next || !confirm}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Update password"}
          </button>
        </Modal>
      )}
    </Section>
  );
}

/** Face ID / Touch ID / fingerprint unlock (native apps only). */
function BiometricToggle({ address }: { address: string }) {
  const { toast } = useToast();
  const [info, setInfo] = useState<BiometricInfo | null>(null);
  const [on, setOn] = useState(() => biometricEnabled(address));
  const [asking, setAsking] = useState(false);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    biometricInfo().then(setInfo);
  }, []);

  if (!info?.available) return null;

  async function turnOn() {
    setBusy(true);
    try {
      await unlockWallet(address, pw); // verify before saving it
    } catch {
      setBusy(false);
      return toast("That password isn't right.", "error");
    }
    try {
      await enableBiometric(address, pw);
      setOn(true);
      setAsking(false);
      setPw("");
      toast(`${info!.label} unlock is on`, "success");
    } catch {
      toast(`Couldn't turn on ${info!.label}.`, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <label className="flex items-center gap-3 rounded-xl bg-ink-soft px-3 py-3 text-sm">
        <span className="flex-1">
          <span className="block font-medium">Unlock with {info.label}</span>
          <span className="block text-[11px] text-ink-muted">
            Instead of typing your password. It stays encrypted on this phone and only{" "}
            {info.label} can release it.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label={`Unlock with ${info.label}`}
          checked={on}
          onChange={async (e) => {
            if (e.target.checked) {
              setAsking(true);
            } else {
              setOn(false);
              await disableBiometric(address);
              toast(`${info.label} unlock is off`, "success");
            }
          }}
          className="h-5 w-5 accent-rouge-600"
        />
      </label>

      {asking && (
        <Modal onClose={busy ? () => {} : () => setAsking(false)} title={`Turn on ${info.label}`}>
          <p className="mb-3 text-sm text-ink-muted">Enter your password once to confirm.</p>
          <input
            className="input"
            type="password"
            placeholder="Password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            autoFocus
            disabled={busy}
            onKeyDown={(e) => e.key === "Enter" && pw && !busy && turnOn()}
          />
          <button className="btn-primary mt-4 w-full py-3" onClick={turnOn} disabled={busy || !pw}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : `Use ${info.label}`}
          </button>
        </Modal>
      )}
    </>
  );
}

function DangerSection({
  address,
  onLock,
  onLogout,
}: {
  address: string;
  onLock: () => void;
  onLogout: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <Section icon={<LogOut className="h-4 w-4" />} title="Session">
      <button className="btn-soft w-full" onClick={openAccountSwitcher}>
        <Users className="h-4 w-4" /> Switch or add account
      </button>
      <button className="btn-soft w-full" onClick={onLock}>
        <LogOut className="h-4 w-4" /> Lock account
      </button>
      <button
        className="btn w-full bg-rouge-950/60 text-rouge-300 hover:bg-rouge-900/60"
        onClick={() => setConfirming(true)}
      >
        <Trash2 className="h-4 w-4" /> Remove account from this device
      </button>
      <DeleteAccountButton />

      {confirming && (
        <Modal onClose={() => setConfirming(false)} title="Remove account?">
          <p className="text-sm text-ink-muted">
            This deletes the encrypted key for{" "}
            <span className="font-mono text-white">{shortAddress(address)}</span>{" "}
            from this device. You can only restore it with your recovery phrase or
            private key.{" "}
            <span className="text-rouge-400">
              Make sure you have a backup first.
            </span>
          </p>
          <div className="mt-4 flex gap-2">
            <button className="btn-soft flex-1" onClick={() => setConfirming(false)}>
              Cancel
            </button>
            <button
              className="btn flex-1 bg-rouge-600 text-white hover:bg-rouge-500"
              onClick={onLogout}
            >
              Remove
            </button>
          </div>
        </Modal>
      )}
    </Section>
  );
}

/** Blocked accounts (unblock here) + the Terms / Privacy links. */
function SafetySection() {
  const gate = useDmGate();
  const blocked = [...gate.blocked];
  return (
    <Section icon={<ShieldCheck className="h-4 w-4" />} title="Safety & help">
      <div>
        <p className="text-sm font-medium">Blocked accounts</p>
        {blocked.length === 0 ? (
          <p className="mt-1 text-sm text-ink-muted">
            You haven't blocked anyone. Block from a post's ••• menu or a profile.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-white/[0.06]">
            {blocked.map((pk) => (
              <li key={pk} className="flex items-center justify-between gap-3 py-2">
                <UserLink pubkey={pk} className="min-w-0 truncate text-sm font-medium" />
                <button className="btn-soft shrink-0 px-3 py-1.5 text-xs" onClick={() => gate.unblock(pk)}>
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        <Link to="/help" className="text-rouge-400 hover:underline">
          Help center
        </Link>
        <Link to="/about" className="text-rouge-400 hover:underline">
          How RouGee works
        </Link>
        <button className="text-rouge-400 hover:underline" onClick={replayTutorial}>
          Replay the intro
        </button>
        <button className="text-rouge-400 hover:underline" onClick={resetTips}>
          Show tips again
        </button>
        <Link to="/terms" className="text-rouge-400 hover:underline">
          Terms of Use
        </Link>
        <Link to="/privacy" className="text-rouge-400 hover:underline">
          Privacy Policy
        </Link>
      </div>
    </Section>
  );
}

/** Phone apps: push notification status + turn on. Hidden elsewhere. */
function NotificationsSection() {
  const { wallet, isExtensionWallet } = useAuth();
  const navigate = useNavigate();
  const [state, setState] = useState<PushState>("unsupported");
  const [everywhere, setEverywhere] = useState(alertsOn);
  useEffect(() => {
    getPushState().then(setState).catch(() => {});
  }, []);
  if (!pushSupported() || isExtensionWallet || !wallet || state === "unsupported") return null;
  return (
    <Section icon={<Bell className="h-4 w-4" />} title="Notifications">
      {state === "granted" ? (
        <>
          <p className="text-sm text-ink-muted">
            On. You'll get likes, comments, follows, reposts, messages and tips.
          </p>
          {alertsSupported() && (
            <label className="mt-3 flex items-start justify-between gap-3 text-sm">
              <span>
                Bluesky and Nostr too
                <span className="block text-xs text-ink-muted">
                  Our server checks your public Bluesky and Nostr activity about once a minute. It never gets your
                  logins or keys.
                </span>
              </span>
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0 accent-rouge-500"
                checked={everywhere}
                onChange={(e) => {
                  setEverywhere(e.target.checked);
                  void setAlertsOn(e.target.checked);
                }}
              />
            </label>
          )}
        </>
      ) : state === "denied" ? (
        <p className="text-sm text-ink-muted">
          Off. Turn them on in your phone's Settings app → RouGee → Notifications.
        </p>
      ) : (
        <button
          className="btn-primary w-full"
          onClick={async () => setState(await startPush(wallet, navigate, { ask: true }))}
        >
          <Bell className="h-4 w-4" /> Turn on notifications
        </button>
      )}
    </Section>
  );
}


/** Your founding number, how many people you brought, and who brought you. */
function InviteStatus() {
  const { publicKey, isExtensionWallet } = useAuth();
  const { data: m } = useMember(publicKey);
  const nameInviter = useNameInviter();
  const { toast } = useToast();
  const [who, setWho] = useState("");
  if (!m?.n) return null;
  const canName = !m.ref && m.canName && !isExtensionWallet;
  return (
    <div className="mt-3 space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {m.founder && <FoundingBadge n={m.n} />}
        <span className="text-ink-muted">
          {m.invited === 0 ? "Nobody has joined from your link yet." : `${m.invited} ${m.invited === 1 ? "person" : "people"} joined through you.`}
          {m.ref && ` Invited by @${m.ref}.`}
        </span>
      </div>
      {canName && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            nameInviter.mutate(who, {
              onSuccess: (r) =>
                r.ref ? toast(`Thanks! @${r.ref} gets the credit.`, "success") : toast("No earlier member has that username.", "error"),
              onError: () => toast("That didn't go through. Try again.", "error"),
            });
          }}
        >
          <input
            className="input min-w-0 flex-1 py-2"
            placeholder="Who invited you? @username"
            aria-label="Who invited you"
            autoCapitalize="none"
            autoCorrect="off"
            value={who}
            onChange={(e) => setWho(e.target.value)}
          />
          <button className="btn-soft px-4 py-2" disabled={!who.trim() || nameInviter.isPending}>
            Save
          </button>
        </form>
      )}
    </div>
  );
}

/** "Invite friends" + your QR code, at the top of Settings. */
function InviteCard() {
  const { address, publicKey } = useAuth();
  const { data: username } = useMyUsername();
  const me = useMyProfile();
  const { toast } = useToast();
  const [qr, setQr] = useState(false);
  if (!address) return null;
  const link = inviteUrl(address, username, publicKey);
  return (
    <div className="overflow-hidden rounded-2xl border border-rouge-500/30 bg-gradient-to-br from-rouge-600/25 via-ink-card to-fuchsia-600/15 p-4">
      <div className="text-base font-semibold">Invite friends to RouGee</div>
      <p className="mt-1 text-sm text-ink-muted">
        Send your link, or let them scan your QR code. They land on your profile and can join in a tap.
      </p>
      <InviteStatus />
      <div className="mt-3 flex gap-2">
        <button
          className="btn-primary flex-1 py-2.5"
          onClick={async () => {
            if ((await shareInvite(link)) === "copied") toast("Invite copied, paste it anywhere", "success");
          }}
        >
          <UserPlus className="h-4 w-4" /> Invite
        </button>
        <button className="btn-soft flex-1 py-2.5" onClick={() => setQr(true)}>
          <QrCode className="h-4 w-4" /> My QR code
        </button>
      </div>
      {qr && (
        <ProfileQrSheet
          address={address}
          pubkey={publicKey}
          username={username}
          name={me?.name}
          avatar={me?.avatarRef}
          isMe
          onClose={() => setQr(false)}
        />
      )}
    </div>
  );
}
