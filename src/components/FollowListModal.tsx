import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Loader2, Users } from "lucide-react";
import { useCombinedFollows } from "@/hooks/useCombinedFollows";
import { useNostrProfile } from "@/hooks/useNostrDms";
import type { FollowDir } from "@/lib/combinedFollows";
import { shortNpub } from "@/lib/nostrAuth";
import { formatCount } from "@/lib/format";
import { read as bskyRead } from "@/lib/bsky";
import type { BskyPerson } from "@/hooks/useBskyFeed";
import { cn } from "@/lib/utils";
import Modal from "./Modal";
import UserRow from "./UserRow";
import BskyPersonRow from "./BskyPersonRow";
import Avatar from "./Avatar";
import { NostrBadge } from "./NostrChat";

/** The rest of a big Bluesky follow list, paged in-app (the combined list
 *  only fetches the first few pages). Skips people already shown. */
function BskyMoreFollows({ actor, dir, have, remaining }: { actor: string; dir: FollowDir; have: string[]; remaining: number }) {
  const [people, setPeople] = useState<BskyPerson[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const cursor = useRef<string | undefined>(undefined);
  const seen = useRef(new Set(have));
  const method = dir === "followers" ? "app.bsky.graph.getFollowers" : "app.bsky.graph.getFollows";
  const key = dir === "followers" ? "followers" : "follows";

  const more = async () => {
    setBusy(true);
    try {
      const add: BskyPerson[] = [];
      // Keep paging until we have something new (early pages are already shown).
      for (let i = 0; i < 8 && add.length < 30; i++) {
        const r = await bskyRead<Record<string, unknown>>(null, method, { actor, limit: 100, cursor: cursor.current });
        for (const p of (r[key] as BskyPerson[]) ?? []) if (!seen.current.has(p.did)) (seen.current.add(p.did), add.push(p));
        cursor.current = r.cursor as string | undefined;
        if (!cursor.current) {
          setDone(true);
          break;
        }
      }
      setPeople((x) => [...x, ...add]);
    } catch {
      setDone(true);
    } finally {
      setBusy(false);
    }
  };

  const left = Math.max(0, remaining - people.length);
  return (
    <>
      {people.map((p) => (
        <BskyPersonRow key={`bm${p.did}`} person={p} />
      ))}
      {!done && left > 0 && (
        <button className="btn-soft w-full py-2.5 text-sky-300" onClick={more} disabled={busy}>
          {busy ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : `Show more from Bluesky (${formatCount(left)})`}
        </button>
      )}
    </>
  );
}

type Tab = "all" | "rouge" | "bsky" | "nostr";
const PAGE = 60;

/** A Nostr account in a follow list. */
function NostrPersonRow({ pubkey }: { pubkey: string }) {
  const { data: p } = useNostrProfile(pubkey);
  const name = p?.name?.trim() || shortNpub(pubkey);
  return (
    <Link to={`/nostr/${pubkey}`} className="flex items-center gap-3">
      <Avatar refUri={p?.picture} seed={pubkey} name={p?.name} size={40} />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-semibold">{name}</span>
          <NostrBadge />
        </div>
        <div className="truncate text-xs text-ink-muted">{p?.nip05 || shortNpub(pubkey)}</div>
      </div>
    </Link>
  );
}

/**
 * Followers / Following across RouGee, Bluesky and Nostr, with tabs per
 * network. People linked across networks are listed once (see combinedFollows).
 */
function CombinedFollowList({ pubkey, dir, emptyText }: { pubkey: string; dir: FollowDir; emptyText: string }) {
  const { t } = useTranslation();
  const q = useCombinedFollows(pubkey, dir);
  const [tab, setTab] = useState<Tab>("all");
  const [shown, setShown] = useState(PAGE);

  if (q.isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
      </div>
    );
  }
  if (!q.data) {
    return <p className="py-12 text-center text-sm text-ink-muted">{t("follows.loadError")}</p>;
  }
  const d = q.data;
  const tabs: { id: Tab; label: string; count?: string }[] = [
    { id: "all", label: "All" },
    { id: "rouge", label: "RouGee", count: formatCount(d.rouge.length) },
    { id: "bsky", label: "Bluesky", count: formatCount(d.bskyCount) },
    { id: "nostr", label: "Nostr", count: d.nostr.length ? `~${formatCount(d.nostr.length)}` : "0" },
  ];
  const rows: JSX.Element[] = [];
  if (tab === "all" || tab === "rouge") d.rouge.forEach((pk) => rows.push(<UserRow key={`r${pk}`} pubkey={pk} />));
  if (tab === "all" || tab === "bsky")
    d.bsky.forEach((p) => rows.push(<BskyPersonRow key={`b${p.did}`} person={p} />));
  if (tab === "all" || tab === "nostr") d.nostr.forEach((pk) => rows.push(<NostrPersonRow key={`n${pk}`} pubkey={pk} />));
  const moreOnBsky = !d.partial && (tab === "all" || tab === "bsky") && d.bskyHandle && d.bskyCount > d.bsky.length;

  return (
    <div>
      <div className="-mx-1 mb-4 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {tabs.map((x) => (
          <button
            key={x.id}
            onClick={() => {
              setTab(x.id);
              setShown(PAGE);
            }}
            className={cn(
              "shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors",
              tab === x.id ? "bg-white text-black" : "bg-white/[0.06] text-ink-muted hover:text-white",
            )}
          >
            {x.label}
            {x.count !== undefined && <span className="ml-1 opacity-70">{x.count}</span>}
          </button>
        ))}
      </div>
      {tab === "nostr" && d.nostr.length > 0 && (
        <p className="mb-3 text-xs text-ink-muted">
          Nostr has no central server, so this is what relays report and may be incomplete.
        </p>
      )}
      {rows.length === 0 && d.partial && q.isFetching ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-ink-border text-ink-muted">
            <Users className="h-7 w-7" />
          </div>
          <p className="text-sm text-ink-muted">{emptyText}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {rows.slice(0, shown)}
          {rows.length > shown && (
            <button className="btn-soft w-full py-2.5" onClick={() => setShown((n) => n + PAGE)}>
              Show more
            </button>
          )}
          {moreOnBsky && rows.length <= shown && (
            <BskyMoreFollows
              actor={d.bskyHandle!}
              dir={dir}
              have={d.bsky.map((p) => p.did)}
              remaining={d.bskyCount - d.bsky.length}
            />
          )}
          {d.partial && q.isFetching && (
            <div className="flex justify-center py-3" role="status" aria-label="Loading more people">
              <Loader2 className="h-4 w-4 animate-spin text-ink-muted" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function FollowingModal({ pubkey, onClose }: { pubkey: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal onClose={onClose} title={t("common.following")} maxWidth="max-w-md">
      <CombinedFollowList pubkey={pubkey} dir="following" emptyText={t("follows.emptyFollowing")} />
    </Modal>
  );
}

export function FollowersModal({ pubkey, onClose }: { pubkey: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal onClose={onClose} title={t("profile.followers")} maxWidth="max-w-md">
      <CombinedFollowList pubkey={pubkey} dir="followers" emptyText={t("follows.emptyFollowers")} />
    </Modal>
  );
}
