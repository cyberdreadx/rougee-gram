import { useState, lazy, Suspense } from "react";
import Modal from "@/components/Modal";
import { openAccountSwitcher } from "@/lib/accountSwitcher";
import { feedImageWidth } from "@/lib/media";
import { useTranslation } from "react-i18next";
import { useParams, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  Loader2,
  Settings,
  Send,
  Grid3x3,
  Clapperboard,
  UserSquare,
  Bookmark,
  AlignLeft,
  Link2,
  QrCode,
  ChevronDown,
} from "lucide-react";
import SmartLink from "@/components/SmartLink";
import type { LucideIcon } from "lucide-react";
import type { SocialPost } from "@rougechain/sdk";
import { useResolvePubkey } from "@/hooks/useResolve";
import { useProfile } from "@/hooks/useProfile";
import { useUserPosts, useArtistStats, useToggleFollow } from "@/hooks/useSocial";
import { useStartConversation, useDmGate } from "@/hooks/useMessenger";
import { useContentFilter } from "@/hooks/useModeration";
import { useSavedPosts } from "@/hooks/useSaved";
import { useSavedNostrPosts } from "@/hooks/useNostrFeed";
import NostrPostCard from "@/components/NostrPostCard";
import TipButton from "@/components/TipButton";
import { useAuth } from "@/store/auth";
import { useToast } from "@/components/Toast";
import Avatar from "@/components/Avatar";
import MediaImage from "@/components/MediaImage";
import PhotoGrid, { toPhotoCells } from "@/components/PhotoGrid";
import PostCard, { TextPostCard } from "@/components/PostCard";
import HighlightsRow from "@/components/HighlightsRow";
import EditProfile from "@/components/EditProfile";
import BlockButton from "@/components/BlockButton";
import { AddToFeedButton } from "@/components/CustomFeeds";
import NoteEditor from "@/components/NoteEditor";
import { FollowingModal, FollowersModal } from "@/components/FollowListModal";
import { latestActiveNote, type Note } from "@/hooks/useNotes";
import { useVerified } from "@/hooks/useVerified";
import VerifiedBadge from "@/components/VerifiedBadge";
import Handle from "@/components/Handle";
import ProfileQrSheet from "@/components/ProfileQr";
import { useUsername } from "@/hooks/useUsername";
import { useCombinedFollows } from "@/hooks/useCombinedFollows";
import { useDmsEnabled } from "@/hooks/useDmsEnabled";
import { Plus, Flag, Copy, Check, MoreHorizontal } from "lucide-react";

/** Display host for a link chip (drops the www. and scheme). */
function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
import { decodeBody } from "@/lib/envelope";
import { displayName, type Profile as ProfileData } from "@/lib/profile";
import { shortAddress, formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";
import ClaimUsernameNudge from "@/components/ClaimUsername";

const ReportModal = lazy(() => import("@/components/ReportModal"));

type ProfileTab = "posts" | "text" | "reels" | "tagged" | "saved";

export default function Profile() {
  const { t } = useTranslation();
  const { address } = useParams<{ address: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const knownPubkey = (location.state as { pubkey?: string } | null)?.pubkey;
  const [searchParams] = useSearchParams();
  const { publicKey: myPubkey, address: myAddress } = useAuth();

  // A brand-new wallet has no on-chain footprint yet, so resolveAddress can't map its
  // rouge1 address (a one-way hash) back to a pubkey. Two fallbacks so a profile still
  // renders instead of "Couldn't find that account":
  //   - it's our own address → use the pubkey we already hold from the session
  //   - a share link carried the pubkey as ?pk= → trust it (a pubkey is public)
  const isMine = Boolean(myPubkey) && (address === myAddress || address === myPubkey);
  const pkParam = searchParams.get("pk") || undefined;
  const effectiveKnown = knownPubkey ?? pkParam ?? (isMine ? myPubkey : undefined);

  const resolved = useResolvePubkey(address, effectiveKnown);
  const pubkey = resolved.data?.publicKey || effectiveKnown || "";

  const { data: profile } = useProfile(pubkey || undefined);
  const stats = useArtistStats(pubkey || undefined);
  const posts = useUserPosts(pubkey || undefined);
  const verified = useVerified(pubkey || undefined);
  const [tab, setTab] = useState<ProfileTab>("posts");
  const [followList, setFollowList] = useState<null | "following" | "followers">(null);
  const followersX = useCombinedFollows(pubkey, "followers");
  const followingX = useCombinedFollows(pubkey, "following");
  const [showNote, setShowNote] = useState(false);

  const isMe = Boolean(pubkey) && pubkey === myPubkey;
  const filter = useContentFilter();
  const gate = useDmGate();
  const dmsEnabled = useDmsEnabled();
  const [reporting, setReporting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  if (resolved.isLoading && !pubkey) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
      </div>
    );
  }

  if (!pubkey) {
    return (
      <div className="py-20 text-center text-sm text-ink-muted">
        {t("profile.notFound")}
      </div>
    );
  }

  const photoCount = toPhotoCells(posts.data?.posts).length;
  const note = latestActiveNote(posts.data?.posts, pubkey);

  // Pinned posts float to the top of the grid (in pin order), badged with a pin.
  const pinnedSet = new Set(profile?.pins ?? []);
  const gridPosts = (() => {
    const all = posts.data?.posts ?? [];
    const pinIds = profile?.pins ?? [];
    if (!pinIds.length) return all;
    const byId = new Map(all.map((p) => [p.id, p]));
    const pinned = pinIds
      .map((id) => byId.get(id))
      .filter((p): p is NonNullable<typeof p> => !!p);
    const rest = all.filter((p) => !pinnedSet.has(p.id));
    return [...pinned, ...rest];
  })();

  return (
    <div className="pb-8">
      <header className="sticky top-[var(--top-bar-h)] z-20 flex items-center justify-between border-b border-white/[0.06] bg-black/60 backdrop-saturate-[1.8] px-4 py-3 backdrop-blur md:top-0">
        {isMe ? (
          <button
            onClick={openAccountSwitcher}
            className="flex min-w-0 items-center gap-1 text-base font-semibold"
            aria-label="Switch account"
          >
            <span className="truncate">{profile ? displayName(profile) : shortAddress(address ?? "")}</span>
            <ChevronDown className="h-4 w-4 shrink-0" />
          </button>
        ) : (
          <h1 className="truncate text-base font-semibold">
            {profile ? displayName(profile) : shortAddress(address ?? "")}
          </h1>
        )}
        {isMe && (
          <button
            className="btn-ghost h-10 w-10 p-0"
            onClick={() => navigate("/settings")}
            aria-label={t("nav.settings")}
          >
            <Settings className="h-5 w-5" />
          </button>
        )}
      </header>

      {/* Cover / banner photo */}
      {profile?.bannerRef && (
        <MediaImage
          refUri={profile.bannerRef}
          alt=""
          width={feedImageWidth()}
          className="h-28 w-full object-cover sm:h-40"
          style={{ objectPosition: `50% ${profile.bannerPos ?? 50}%` }}
        />
      )}

      {/* Profile head — extra top padding leaves room for the note bubble that
          floats above the avatar so it clears the sticky header (see ProfileNote). */}
      <div className="px-4 pb-5 pt-14">
        <div className="flex items-center gap-5">
          <ProfileNote
            note={note}
            isMe={isMe}
            avatarRef={profile?.avatarRef}
            seed={pubkey}
            name={profile?.name}
            onEdit={() => setShowNote(true)}
          />
          <div className="flex flex-1 justify-around text-center">
            <Stat label={t("profile.posts")} value={photoCount} />
            {/* RouGee counts (live) plus Bluesky and Nostr, duplicates removed. */}
            <Stat
              label={t("profile.followers")}
              value={(stats.data?.followers ?? 0) + (followersX.data?.extra ?? 0)}
              onClick={pubkey ? () => setFollowList("followers") : undefined}
            />
            <Stat
              label={t("profile.followingStat")}
              value={(stats.data?.following ?? 0) + (followingX.data?.extra ?? 0)}
              onClick={pubkey ? () => setFollowList("following") : undefined}
            />
          </div>
        </div>

        <div className="mt-4">
          <div className="flex items-center gap-1 font-semibold">
            <span>{profile ? displayName(profile) : shortAddress(address ?? "")}</span>
            {verified && <VerifiedBadge size={18} />}
          </div>
          <Handle pubkey={pubkey} className="text-sm" />
          <CopyAddress address={profile?.address ?? address ?? ""} />
          {profile?.bio && (
            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">
              {profile.bio}
            </p>
          )}
          {profile?.links && profile.links.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {profile.links.map((l) => (
                <SmartLink
                  key={l.url}
                  href={l.url}
                  rel="noopener noreferrer nofollow"
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-ink-soft px-3 py-1.5 text-sm font-medium text-rouge-400 hover:bg-ink-border"
                >
                  <Link2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{l.label || linkHost(l.url)}</span>
                </SmartLink>
              ))}
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap gap-2" data-testid="profile-actions">
          {isMe ? (
            <EditProfileButton profile={profile} />
          ) : (
            <>
              <FollowButton pubkey={pubkey} isFollowing={stats.data?.isFollowing} />
              {dmsEnabled && <MessageButton pubkey={pubkey} />}
            </>
          )}
          <TipButton
            toAddress={profile?.address ?? address}
            toName={profile?.name}
            className="btn-soft flex h-10 w-11 shrink-0 items-center justify-center p-0"
            iconClassName="h-4 w-4"
          />
          <ShareProfileButton
            address={profile?.address ?? address ?? ""}
            pubkey={pubkey}
            name={profile?.name}
            avatar={profile?.avatarRef}
            isMe={isMe}
          />
          {!isMe && pubkey && (
            <button
              className="btn-soft flex h-10 w-11 shrink-0 items-center justify-center p-0"
              onClick={() => setMenuOpen(true)}
              aria-label="More options"
              title="More"
              data-testid="profile-more"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          )}
        </div>
        {menuOpen && pubkey && (
          <Modal onClose={() => setMenuOpen(false)} title={profile?.name || "More"}>
            <div className="space-y-0.5" data-testid="profile-menu">
              <AddToFeedButton
                member={{ id: pubkey, network: "rouge", name: profile?.name }}
                label
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium hover:bg-white/5"
              />
              <button
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium hover:bg-white/5"
                onClick={() => {
                  setMenuOpen(false);
                  setReporting(true);
                }}
              >
                <Flag className="h-4 w-4" />
                <span>Report account</span>
              </button>
              <BlockButton pubkey={pubkey} row />
            </div>
          </Modal>
        )}
      </div>

      {/* Story Highlights */}
      {pubkey && <HighlightsRow pubkey={pubkey} isMe={isMe} />}

      {isMe && <ClaimUsernameNudge className="mx-4 mb-4" />}

      {/* Tabs */}
      <div className="flex border-t border-ink-border">
        <TabButton active={tab === "posts"} onClick={() => setTab("posts")} icon={Grid3x3} label={t("profile.tabPosts")} />
        <TabButton active={tab === "text"} onClick={() => setTab("text")} icon={AlignLeft} label={t("profile.tabText")} />
        <TabButton active={tab === "reels"} onClick={() => setTab("reels")} icon={Clapperboard} label={t("profile.tabReels")} />
        <TabButton active={tab === "tagged"} onClick={() => setTab("tagged")} icon={UserSquare} label={t("profile.tabTagged")} />
        {isMe && (
          <TabButton active={tab === "saved"} onClick={() => setTab("saved")} icon={Bookmark} label={t("profile.tabSaved")} />
        )}
      </div>

      {/* Tab content */}
      {!isMe && filter.isBlockedAccount(pubkey) ? (
        <div className="px-6 py-16 text-center">
          <p className="text-sm font-semibold">
            {gate.blocked.has(pubkey) ? "You blocked this account" : "This account isn't available"}
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            {gate.blocked.has(pubkey)
              ? "Their posts, comments and stories are hidden from you. Tap the block button to undo."
              : "It was removed for breaking our Terms of Use."}
          </p>
        </div>
      ) : (
      <div className="p-0.5 sm:p-1">
        {tab === "posts" && (
          <PhotoGrid
            posts={gridPosts}
            isLoading={posts.isLoading}
            pinnedIds={pinnedSet}
          />
        )}
        {tab === "text" && (
          <TextPostList
            posts={posts.data?.posts}
            isLoading={posts.isLoading}
            profile={profile}
          />
        )}
        {tab === "reels" && (
          <PhotoGrid
            posts={posts.data?.posts}
            isLoading={posts.isLoading}
            only="reels"
            emptyLabel={t("profile.noReels")}
          />
        )}
        {tab === "tagged" && <TaggedEmpty />}
        {tab === "saved" && isMe && <SavedGrid />}
      </div>
      )}

      {reporting && pubkey && (
        <Suspense fallback={null}>
          <ReportModal
            noun="account"
            target={{ kind: "account", id: pubkey, author: pubkey }}
            onClose={() => setReporting(false)}
            onBlock={myPubkey && !gate.blocked.has(pubkey) ? () => gate.block(pubkey) : undefined}
          />
        </Suspense>
      )}

      {followList === "following" && pubkey && (
        <FollowingModal pubkey={pubkey} onClose={() => setFollowList(null)} />
      )}
      {followList === "followers" && pubkey && (
        <FollowersModal pubkey={pubkey} onClose={() => setFollowList(null)} />
      )}

      {showNote && isMe && (
        <NoteEditor note={note} onClose={() => setShowNote(false)} />
      )}
    </div>
  );
}

/** Avatar with an Instagram-style 24h "note" bubble floating above it. Tappable
 *  to set/clear on your own profile; read-only on others'. */
function ProfileNote({
  note,
  isMe,
  avatarRef,
  seed,
  name,
  onEdit,
}: {
  note: Note | null;
  isMe: boolean;
  avatarRef?: string;
  seed: string;
  name?: string;
  onEdit: () => void;
}) {
  const { t } = useTranslation();
  const showChip = Boolean(note) || isMe;
  const inner = (
    <>
      {showChip && (
        <div className="absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2">
          <div className="relative max-w-[120px] rounded-2xl rounded-bl-sm bg-ink-card px-3 py-1.5 text-center text-[11px] leading-tight shadow-lg">
            {note ? (
              <span className="line-clamp-2 text-white">{note.text}</span>
            ) : (
              <span className="text-ink-muted">{t("profile.note")}</span>
            )}
            <span className="absolute -bottom-1 left-3 h-2 w-2 rounded-full bg-ink-card" />
          </div>
        </div>
      )}
      <Avatar refUri={avatarRef} seed={seed} name={name} size={84} />
      {isMe && !note && (
        <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-rouge-600 ring-2 ring-ink">
          <Plus className="h-3.5 w-3.5 text-white" />
        </span>
      )}
    </>
  );

  if (isMe) {
    return (
      <button
        type="button"
        onClick={onEdit}
        className="relative shrink-0"
        aria-label={t("profile.editNote")}
      >
        {inner}
      </button>
    );
  }
  return <div className="relative shrink-0">{inner}</div>;
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: LucideIcon;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex flex-1 items-center justify-center border-t-2 py-3 transition-colors",
        active
          ? "border-white text-white"
          : "border-transparent text-ink-muted hover:text-white",
      )}
      aria-label={label}
      aria-selected={active}
      role="tab"
    >
      <Icon className="h-5 w-5" strokeWidth={active ? 2.25 : 2} />
    </button>
  );
}

/** Top-level plain-text posts (thread roots and standalone text posts) as a
 *  scrolling list — the media grid can't represent them. Continuation parts and
 *  comments (which carry `reply_to_id`) are excluded; a thread shows as its root
 *  and expands on the detail page. */
function TextPostList({
  posts,
  isLoading,
  profile,
}: {
  posts?: SocialPost[];
  isLoading: boolean;
  profile?: ProfileData;
}) {
  const { t } = useTranslation();
  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
      </div>
    );
  }
  // Text posts + reposts (reposts are the reposter's own posts, shown here as
  // their "timeline" rather than in the media grid).
  const texts = (posts ?? []).filter((p) => {
    if (p.reply_to_id) return false;
    const k = decodeBody(p.body).kind;
    return k === "text" || k === "repost";
  });
  if (texts.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-ink-border text-ink-muted">
          <AlignLeft className="h-7 w-7" />
        </div>
        <div>
          <h3 className="font-semibold">{t("profile.noTextPosts")}</h3>
          <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
            {t("profile.textPostsHint")}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-[620px] px-3 sm:px-0">
      {texts.map((p) =>
        decodeBody(p.body).kind === "repost" ? (
          <PostCard key={p.id} post={p} />
        ) : (
          <TextPostCard key={p.id} post={p} profile={profile} />
        ),
      )}
    </div>
  );
}

function SavedGrid() {
  const { t } = useTranslation();
  const saved = useSavedPosts();
  const nostrSaved = useSavedNostrPosts();
  const hasRouge = (saved.data?.length ?? 0) > 0;
  const hasNostr = nostrSaved.length > 0;

  if (!saved.isLoading && !hasRouge && !hasNostr) {
    return <PhotoGrid posts={[]} isLoading={false} emptyLabel={t("profile.savedEmpty")} />;
  }
  return (
    <>
      {(saved.isLoading || hasRouge) && (
        <PhotoGrid
          posts={saved.data}
          isLoading={saved.isLoading}
          emptyLabel={t("profile.savedEmpty")}
        />
      )}
      {hasNostr && (
        <div className="border-t border-ink-border">
          {nostrSaved.map((p) => (
            <NostrPostCard key={p.id} post={p} />
          ))}
        </div>
      )}
    </>
  );
}

function TaggedEmpty() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-ink-border text-ink-muted">
        <UserSquare className="h-7 w-7" />
      </div>
      <div>
        <h3 className="font-semibold">{t("profile.noTagged")}</h3>
        <p className="mx-auto mt-1 max-w-xs text-sm text-ink-muted">
          {t("profile.taggedHint")}
        </p>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  onClick,
}: {
  label: string;
  value: number;
  onClick?: () => void;
}) {
  const { t } = useTranslation();
  const inner = (
    <>
      <div className="text-lg font-bold">{formatCount(value)}</div>
      <div className="text-xs text-ink-muted">{label}</div>
    </>
  );
  if (!onClick) return <div>{inner}</div>;
  return (
    <button
      onClick={onClick}
      className="rounded-lg transition-colors hover:bg-white/5"
      aria-label={t("profile.viewTab", { label })}
    >
      {inner}
    </button>
  );
}

function FollowButton({
  pubkey,
  isFollowing,
}: {
  pubkey: string;
  isFollowing?: boolean;
}) {
  const { t } = useTranslation();
  const follow = useToggleFollow(pubkey);
  const { toast } = useToast();
  return (
    <button
      className={cn("flex-1", isFollowing ? "btn-soft" : "btn-primary")}
      disabled={follow.isPending}
      onClick={() =>
        follow.mutate(undefined, {
          onError: (e) =>
            toast(e instanceof Error ? e.message : t("common.failed"), "error"),
        })
      }
    >
      {follow.isPending ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : isFollowing ? (
        t("common.following")
      ) : (
        t("common.follow")
      )}
    </button>
  );
}

function MessageButton({ pubkey }: { pubkey: string }) {
  const { t } = useTranslation();
  const start = useStartConversation();
  const navigate = useNavigate();
  const { toast } = useToast();
  return (
    <button
      className="btn-soft flex-1"
      disabled={start.isPending}
      onClick={() =>
        start.mutate([pubkey], {
          onSuccess: (id) => navigate(`/messages/${id}`),
          onError: (e) => toast(e instanceof Error ? e.message : t("common.failed"), "error"),
        })
      }
    >
      {start.isPending ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <>
          <Send className="h-4 w-4" /> {t("common.message")}
        </>
      )}
    </button>
  );
}

function EditProfileButton({ profile }: { profile?: import("@/lib/profile").Profile }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn-soft flex-1" onClick={() => setOpen(true)} disabled={!profile}>
        {t("common.editProfile")}
      </button>
      {open && profile && <EditProfile profile={profile} onClose={() => setOpen(false)} />}
    </>
  );
}

function ShareProfileButton({
  address,
  pubkey,
  name,
  avatar,
  isMe,
}: {
  address: string;
  pubkey?: string;
  name?: string;
  avatar?: string;
  isMe: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { data: username } = useUsername(pubkey);
  return (
    <>
      <button className="btn-soft h-10 w-11 shrink-0 p-0" onClick={() => setOpen(true)} aria-label={t("profile.shareProfile")}>
        <QrCode className="h-4 w-4" />
      </button>
      {open && address && (
        <ProfileQrSheet
          address={address}
          pubkey={pubkey}
          username={username}
          name={name}
          avatar={avatar}
          isMe={isMe}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** The wallet address under a profile's name: tap to copy the full address. */
function CopyAddress({ address }: { address: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  if (!address) return null;
  return (
    <button
      type="button"
      className="flex items-center gap-1.5 font-mono text-sm text-ink-muted transition-colors hover:text-white active:scale-[0.98]"
      title="Copy wallet address"
      aria-label="Copy wallet address"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(address);
          setCopied(true);
          toast("Wallet address copied", "success");
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast("Couldn't copy", "error");
        }
      }}
    >
      {shortAddress(address, 14, 8)}
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}
