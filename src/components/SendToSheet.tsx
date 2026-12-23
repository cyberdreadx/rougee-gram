import { useMemo, useRef, useState, type ReactElement } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2, Search } from "lucide-react";
import { useAuth } from "@/store/auth";
import {
  convoParticipants,
  useConversationBuckets,
  useMessengerDirectory,
  useSendDm,
  useStartConversation,
} from "@/hooks/useMessenger";
import { useNostrConversations, useNostrProfile, useSendNostrDm } from "@/hooks/useNostrDms";
import { useBskyConvos, useSendBskyTo } from "@/hooks/useBskyChat";
import { useNostrSocial } from "@/hooks/useNostrFeed";
import { useFollowing } from "@/hooks/useSocial";
import { useProfile } from "@/hooks/useProfile";
import { useDebounced, usePeopleSearch } from "@/hooks/useSearch";
import { searchActors } from "@/lib/bsky";
import { convoForMember } from "@/lib/bskyChat";
import { displayName } from "@/lib/profile";
import { shortAddress } from "@/lib/format";
import { cn } from "@/lib/utils";
import Avatar from "./Avatar";
import Modal from "./Modal";
import { useToast } from "./Toast";
import { NostrBadge, isNostrRequest, nostrName } from "./NostrChat";
import { BskyBadge, bskyMemberName, bskyOthers } from "./BskyChat";

const NOBODY: string[] = [];

type SendState = "idle" | "sending" | "sent";
interface SendProps {
  state: SendState;
  onSend: () => Promise<void>;
}

/** Pick who gets the link: your chats first, then people you follow or search for. */
export default function SendToSheet({ url, onClose }: { url: string; onClose: () => void }) {
  const { publicKey, address } = useAuth();
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim(), 300);

  const { primary, isLoading, gate } = useConversationBuckets();
  const nostr = useNostrConversations();
  const bsky = useBskyConvos();
  const { follows, mutes } = useNostrSocial();
  const { data: following } = useFollowing(publicKey || undefined);
  const { data: dir } = useMessengerDirectory();
  const people = usePeopleSearch(query, following ?? NOBODY, !!query);
  const { data: actors } = useQuery({
    queryKey: ["bsky-actors", query],
    enabled: !!query && bsky.connected,
    staleTime: 60_000,
    queryFn: () => searchActors(address, query, 6).then((r) => r.actors),
  });

  const startRouge = useStartConversation();
  const sendRouge = useSendDm();
  const sendNostr = useSendNostrDm();
  const sendBsky = useSendBskyTo();

  const nostrChats = nostr.conversations.filter(
    (c) =>
      !c.peers.some((p) => gate.blocked.has(p) || mutes.has(p)) && !isNostrRequest(c, { accepted: gate.accepted, follows }),
  );
  const bskyChats = (bsky.data ?? []).filter(
    (c) => (c.status !== "request" || gate.accepted.has(`bsky:${c.id}`)) && !bskyOthers(c, bsky.me).some((m) => gate.blocked.has(m.did)),
  );

  // People without a chat yet.
  const inRouge = useMemo(
    () =>
      new Set(
        primary.map((c) => convoParticipants(c).filter((p) => p !== publicKey)).filter((o) => o.length === 1).map((o) => o[0]),
      ),
    [primary, publicKey],
  );
  const inNostr = new Set(nostrChats.filter((c) => c.peers.length === 1).map((c) => c.peers[0]));
  const inBsky = new Set(bskyChats.map((c) => bskyOthers(c, bsky.me)[0]?.did));
  const newRouge = (query ? people.rouge : isLoading ? NOBODY : (following ?? NOBODY)).filter(
    (pk) => pk !== publicKey && !inRouge.has(pk) && !gate.blocked.has(pk) && !!dir?.get(pk)?.encryptionPublicKey,
  );
  const newNostr = query ? people.nostr.filter((p) => !inNostr.has(p.pubkey) && !mutes.has(p.pubkey)).slice(0, 8) : [];
  const newBsky = query ? (actors ?? []).filter((a) => a.did !== bsky.me && !inBsky.has(a.did)) : [];
  const nothing = !primary.length && !nostrChats.length && !bskyChats.length && !newRouge.length && !newNostr.length && !newBsky.length;

  // What was sent is kept here, by person: a first message turns someone from
  // "people" into a chat, which must not bring their Send button back.
  const [states, setStates] = useState<Record<string, SendState>>({});
  const sender = (key: string, run: () => Promise<unknown>) => ({
    state: states[key] ?? ("idle" as const),
    onSend: async () => {
      if (states[key] && states[key] !== "idle") return;
      const mark = (v: SendState) => setStates((m) => ({ ...m, [key]: v }));
      mark("sending");
      try {
        await run();
        mark("sent");
      } catch (e) {
        mark("idle");
        toast(e instanceof Error ? e.message : "Couldn't send", "error");
      }
    },
  });

  const rows: { key: string; el: ReactElement }[] = [];
  const add = (key: string, el: ReactElement) => rows.push({ key, el });
  for (const c of primary) {
    const ids = convoParticipants(c);
    const others = ids.filter((p) => p !== publicKey);
    const key = `rouge:${others.length > 1 ? c.id : others[0]}`;
    add(
      key,
      <RougeRow
        key={key}
        pubkey={others[0] ?? publicKey}
        group={others.length > 1 ? others.length + 1 : 0}
        filter={query}
        matched={people.rouge.includes(others[0])}
        {...sender(key, () => sendRouge.mutateAsync({ conversationId: c.id, participantIds: ids, text: url }))}
      />,
    );
  }
  for (const c of nostrChats) {
    const key = `nostr:${c.peers.join()}`;
    add(
      key,
      <NostrRow
        key={key}
        pubkey={c.peers[0]}
        group={c.peers.length > 1 ? c.peers.length + 1 : 0}
        filter={query}
        {...sender(key, () => sendNostr.mutateAsync({ peers: c.peers, text: url }))}
      />,
    );
  }
  for (const c of bskyChats) {
    const others = bskyOthers(c, bsky.me);
    const o = others[0];
    const name = others.length > 1 ? `Group · ${others.length + 1}` : bskyMemberName(o);
    if (!hit(query, name, o?.handle)) continue;
    const key = `bsky:${others.length > 1 || !o ? c.id : o.did}`;
    add(
      key,
      <Row
        key={key}
        avatar={o?.avatar}
        seed={o?.did ?? c.id}
        name={name}
        badge={<BskyBadge />}
        {...sender(key, () => sendBsky.mutateAsync({ convoId: c.id, text: url }))}
      />,
    );
  }
  for (const pk of newRouge.slice(0, 30)) {
    const key = `rouge:${pk}`;
    add(
      key,
      <RougeRow
        key={key}
        pubkey={pk}
        filter=""
        {...sender(key, async () => {
          const id = await startRouge.mutateAsync([pk]);
          await sendRouge.mutateAsync({ conversationId: id, participantIds: [publicKey, pk], text: url });
        })}
      />,
    );
  }
  for (const a of newBsky) {
    const key = `bsky:${a.did}`;
    add(
      key,
      <Row
        key={key}
        avatar={a.avatar}
        seed={a.did}
        name={a.displayName?.trim() || a.handle}
        badge={<BskyBadge />}
        {...sender(key, async () => {
          const convo = await convoForMember(address, a.did);
          await sendBsky.mutateAsync({ convoId: convo.id, text: url });
        })}
      />,
    );
  }
  for (const p of newNostr) {
    const key = `nostr:${p.pubkey}`;
    add(
      key,
      <Row
        key={key}
        avatar={p.profile.picture}
        seed={p.pubkey}
        name={nostrName(p.pubkey, p.profile)}
        badge={<NostrBadge />}
        {...sender(key, () => sendNostr.mutateAsync({ peers: [p.pubkey], text: url }))}
      />,
    );
  }
  // Rows keep their place while the sheet is open (chats reorder on every
  // message), so a tap can't land on someone else.
  const places = useRef({ query, at: new Map<string, number>() });
  if (places.current.query !== query) places.current = { query, at: new Map() };
  const at = places.current.at;
  for (const x of rows) if (!at.has(x.key)) at.set(x.key, at.size);
  rows.sort((x, y) => at.get(x.key)! - at.get(y.key)!);

  return (
    <Modal onClose={onClose} title="Send to" layer="z-[80]">
      <div className="mb-2 flex items-center gap-2 rounded-xl bg-ink-soft px-3">
        <Search className="h-4 w-4 shrink-0 text-ink-muted" />
        <input
          className="w-full bg-transparent py-2.5 text-sm outline-none placeholder:text-ink-muted"
          placeholder="Search people"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
        />
      </div>
      <div className="h-[50vh] overflow-y-auto overscroll-contain" data-testid="send-to-list">
        {rows.map((x) => x.el)}
        {(isLoading || people.loading) && nothing ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
          </div>
        ) : nothing ? (
          <p className="px-4 py-10 text-center text-sm text-ink-muted">
            {query ? "Nobody found who can get messages." : "No chats yet. Search for someone to send this to."}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function hit(filter: string, ...names: (string | undefined)[]): boolean {
  const f = filter.replace(/^@/, "").toLowerCase();
  return !f || names.some((n) => n?.toLowerCase().includes(f));
}

function RougeRow({ pubkey, group, filter, matched, ...send }: { pubkey: string; group?: number; filter: string; matched?: boolean } & SendProps) {
  const { data: profile } = useProfile(pubkey);
  const name = group ? `Group · ${group}` : profile ? displayName(profile) : shortAddress(pubkey, 8, 4);
  if (!matched && !hit(filter, name)) return null;
  return <Row avatar={profile?.avatarRef} seed={pubkey} name={name} {...send} />;
}

function NostrRow({ pubkey, group, filter, ...send }: { pubkey: string; group?: number; filter: string } & SendProps) {
  const { data: profile } = useNostrProfile(pubkey);
  const name = group ? `Group · ${group}` : nostrName(pubkey, profile);
  if (!hit(filter, name, profile?.nip05)) return null;
  return <Row avatar={profile?.picture} seed={pubkey} name={name} badge={<NostrBadge />} {...send} />;
}

function Row({ avatar, seed, name, badge, state, onSend }: { avatar?: string; seed: string; name: string; badge?: React.ReactNode } & SendProps) {
  return (
    <div className="flex items-center gap-3 py-2" data-testid="send-to-row">
      <Avatar refUri={avatar} seed={seed} name={name} size={40} />
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="truncate text-sm font-semibold">{name}</span>
        {badge}
      </span>
      <button
        onClick={() => void onSend()}
        disabled={state !== "idle"}
        className={cn(
          "flex h-8 w-20 shrink-0 items-center justify-center gap-1 rounded-full text-xs font-semibold",
          state === "sent" ? "bg-white/10 text-ink-muted" : "bg-rouge-600 text-white",
        )}
      >
        {state === "sending" ? <Loader2 className="h-4 w-4 animate-spin" /> : state === "sent" ? <><Check className="h-3.5 w-3.5" /> Sent</> : "Send"}
      </button>
    </div>
  );
}
