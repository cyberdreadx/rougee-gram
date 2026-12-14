import { useEffect, useState } from "react";
import { proxiedImage, onProxyError } from "@/lib/imageProxy";
import { useParams, Link } from "react-router-dom";
import { AddToFeedButton } from "@/components/CustomFeeds";
import FeedList from "@/components/FeedList";
import { ArrowLeft, MessageCircle, Globe, ExternalLink, Loader2, Link as LinkIcon, UserPlus, UserCheck, Ban, Copy, Check } from "lucide-react";
import { useNostrAuthor, useNostrSocial } from "@/hooks/useNostrFeed";
import { npub, shortNpub } from "@/lib/nostrAuth";
import { loadNostrLists, setFollow, setBlock } from "@/lib/nostrSocial";
import { useAuth } from "@/store/auth";
import { cn } from "@/lib/utils";
import Avatar from "@/components/Avatar";
import { useDmsEnabled } from "@/hooks/useDmsEnabled";
import { nostrConvoId } from "@/lib/nostrDm";

/**
 * A Nostr author's profile, viewed inside rougee-gram: their kind-0 identity +
 * recent notes. Reached by tapping a Nostr author's name/avatar in the feed.
 */
export default function NostrProfile() {
  const { pubkey } = useParams<{ pubkey: string }>();
  const { notes, profile, loading } = useNostrAuthor(pubkey);

  const { address } = useAuth();
  const owner = address || "anon";
  const { follows, mutes } = useNostrSocial();
  const [busy, setBusy] = useState<null | "follow" | "block">(null);
  useEffect(() => {
    loadNostrLists(owner);
  }, [owner]);

  const dmsEnabled = useDmsEnabled();
  const following = !!(pubkey && follows.has(pubkey));
  const blocked = !!(pubkey && mutes.has(pubkey));
  const toggleFollow = async () => {
    if (!pubkey) return;
    setBusy("follow");
    await setFollow(owner, pubkey, !following);
    setBusy(null);
  };
  const toggleBlock = async () => {
    if (!pubkey) return;
    setBusy("block");
    await setBlock(owner, pubkey, !blocked);
    setBusy(null);
  };

  const [copied, setCopied] = useState(false);
  const copyNpub = () => {
    if (!pubkey) return;
    navigator.clipboard.writeText(npub(pubkey));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const name = profile?.name?.trim() || (pubkey ? shortNpub(pubkey) : "");
  const njump = pubkey ? `https://njump.me/${npub(pubkey)}` : "#";

  return (
    <div>
      <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/[0.06] bg-black/60 backdrop-saturate-[1.8] px-4 py-3 backdrop-blur">
        <Link to="/" aria-label="Back" className="text-ink-muted hover:text-white">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <span className="truncate font-semibold">{name}</span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-ink-border px-1.5 py-px text-[10px] text-ink-muted">
          <Globe className="h-2.5 w-2.5" /> Nostr
        </span>
      </div>

      {profile?.banner && (
        <img src={profile.banner} alt="" className="h-28 w-full object-cover" />
      )}

      <div className="flex items-start gap-4 px-4 py-4">
        <div className="shrink-0 rounded-full p-0.5 ring-2 ring-rouge-500/40">
          {profile?.picture ? (
            <img
              src={proxiedImage(profile.picture, 80)}
              onError={(e) => onProxyError(e.currentTarget, profile.picture!)}
              alt=""
              className="h-20 w-20 rounded-full object-cover"
            />
          ) : (
            <Avatar seed={pubkey ?? ""} name={name} size={80} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-lg font-semibold">{name}</div>
          {profile?.nip05 && (
            <div className="truncate text-xs text-ink-muted">
              {profile.nip05.replace(/^_@/, "")}
            </div>
          )}
          <div className="mt-0.5 text-xs text-ink-muted">{notes.length} notes</div>
          {profile?.about && (
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink-muted">
              {profile.about}
            </p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
            <button onClick={copyNpub} className="inline-flex items-center gap-1.5 hover:text-white">
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {pubkey ? shortNpub(pubkey) : ""}
            </button>
            {profile?.website && (
              <a
                href={profile.website}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 hover:text-white"
              >
                <LinkIcon className="h-3.5 w-3.5" />
                {profile.website.replace(/^https?:\/\//, "").replace(/\/$/, "")}
              </a>
            )}
            <a
              href={njump}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" /> View on Nostr
            </a>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 px-4 pb-4">
        <button
          onClick={toggleFollow}
          disabled={busy !== null}
          className={cn(
            "flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-semibold transition disabled:opacity-60",
            following
              ? "border border-ink-border text-white hover:border-rose-500/50 hover:text-rose-400"
              : "bg-rouge-600 text-white hover:bg-rouge-500",
          )}
        >
          {following ? <UserCheck className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
          {following ? "Following" : "Follow"}
        </button>
        {pubkey && dmsEnabled && address && (
          <Link
            to={`/messages/${encodeURIComponent(nostrConvoId([pubkey]))}`}
            className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-ink-border px-4 py-1.5 text-sm font-semibold text-white transition hover:border-white/30"
          >
            <MessageCircle className="h-4 w-4" /> Message
          </Link>
        )}
        {pubkey && (
          <AddToFeedButton
            member={{ id: pubkey, network: "nostr", name: profile?.name?.trim() || undefined }}
            label
            className="flex items-center gap-1.5 whitespace-nowrap rounded-full border border-ink-border px-4 py-1.5 text-sm font-semibold text-ink-muted transition hover:text-white"
          />
        )}
        <button
          onClick={toggleBlock}
          disabled={busy !== null}
          className={cn(
            "flex items-center gap-1.5 whitespace-nowrap rounded-full border px-4 py-1.5 text-sm font-semibold transition disabled:opacity-60",
            blocked
              ? "border-rose-500/60 text-rose-400"
              : "border-ink-border text-ink-muted hover:text-white",
          )}
        >
          <Ban className="h-4 w-4" />
          {blocked ? "Unblock" : "Block"}
        </button>
      </div>

      <div className="border-t border-ink-border">
        {loading && notes.length === 0 ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
          </div>
        ) : notes.length === 0 ? (
          <p className="px-4 py-16 text-center text-sm text-ink-muted">No posts yet.</p>
        ) : (
          <FeedList posts={notes} isLoading={false} />
        )}
      </div>
    </div>
  );
}
