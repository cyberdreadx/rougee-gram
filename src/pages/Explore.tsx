import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Search, X, ArrowRight, Hash, Loader2, TrendingUp } from "lucide-react";
import { soundsEnabled } from "@/lib/sounds";
import type { SocialPost } from "@rougechain/sdk";
import { useGlobalTimeline } from "@/hooks/useSocial";
import { useHashtagFeed } from "@/hooks/useNostrFeed";
import ExploreGrid from "@/components/ExploreGrid";
import { useExploreFilter } from "@/hooks/useExploreFilter";
import FeedList from "@/components/FeedList";
import WhoToFollow from "@/components/WhoToFollow";
import UserRow from "@/components/UserRow";
import { shortAddress } from "@/lib/format";
import { useDebounced, usePostSearch, usePeopleSearch, nostrKeyFrom, queryWords, type NostrPerson } from "@/hooks/useSearch";
import { toMs, type FeedPost } from "@/lib/nostrFeed";
import { useBskyPeopleSearch, useBskyPostSearch, useBskyTag, type BskyPerson } from "@/hooks/useBskyFeed";
import { interleave } from "@/lib/bskyFeed";
import BskyPersonRow from "@/components/BskyPersonRow";
import { shortNpub } from "@/lib/nostrAuth";
import { proxiedImage, onProxyError } from "@/lib/imageProxy";
import { cn } from "@/lib/utils";

export default function Explore() {
  const { t } = useTranslation();
  const { data, isLoading } = useGlobalTimeline();
  const [q, setQ] = useState("");
  const authors = useMemo(() => uniqueAuthors(data), [data]);
  const searching = q.trim().length > 0;

  return (
    <div>
      <header className="sticky top-[var(--top-bar-h)] z-20 border-b border-white/[0.06] bg-black/60 backdrop-saturate-[1.8] p-3 backdrop-blur md:top-0">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            className="input rounded-full pl-9 pr-9"
            data-tip="explore-search"
            placeholder={t("explore.searchPlaceholder")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          {searching && (
            <button
              onClick={() => setQ("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-muted hover:text-white"
              aria-label={t("explore.clear")}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      {searching ? (
        <SearchResults query={q} authors={authors} />
      ) : (
        <>
          {soundsEnabled() && (
            <Link
              to="/sounds"
              className="mx-3 mt-3 flex items-center gap-2 rounded-xl border border-ink-border bg-ink-soft px-3 py-2.5 text-sm font-medium transition-colors hover:bg-white/5"
            >
              <TrendingUp className="h-4 w-4 text-rouge-400" /> {t("sound.trending")}
              <ArrowRight className="ml-auto h-4 w-4 text-ink-muted" />
            </Link>
          )}
          <div className="p-3 lg:hidden">
            <WhoToFollow limit={5} />
          </div>
          <div className="p-0.5 sm:p-1">
            <ExploreGrid posts={data} isLoading={isLoading} showSponsored />
          </div>
          {/* Discovery is text-heavy too — the media grid hides text posts, so
              show the latest ones here or they'd be invisible. */}
          <h2 className="px-4 pb-1 pt-5 text-xs font-semibold uppercase tracking-wide text-ink-muted">
            {t("explore.latestPosts")}
          </h2>
          <FeedList
            posts={data}
            isLoading={isLoading}
            textOnly
            showSponsored
            emptyState={
              <div className="px-6 py-10 text-center text-sm text-ink-muted">
                {t("explore.noTextPosts")}
              </div>
            }
          />
        </>
      )}
    </div>
  );
}

type SearchTab = "top" | "latest" | "people" | "tags";

/**
 * X-style tabbed search. Top / Latest search public posts on Nostr (full-text
 * search relays) plus RouGee posts — whole phrases, not just one word. People
 * finds RouGee accounts and Nostr profiles; Tags shows the hashtag feed and
 * related tags.
 */
function SearchResults({ query, authors }: { query: string; authors: string[] }) {
  const { t } = useTranslation();
  const debounced = useDebounced(query.trim(), 350);
  const isTagQuery = /^#/.test(query.trim());
  const isPersonQuery =
    /^@/.test(query.trim()) || /^rouge1[0-9a-z]{6,}$/i.test(query.trim()) || !!nostrKeyFrom(query);
  const [tab, setTab] = useState<SearchTab>(isTagQuery ? "tags" : isPersonQuery ? "people" : "top");
  // Jump to the obvious tab when the query's shape says so (#tag, @name, key).
  useEffect(() => {
    if (isTagQuery) setTab("tags");
    else if (isPersonQuery) setTab("people");
  }, [isTagQuery, isPersonQuery]);

  const postsOn = tab === "top" || tab === "latest" || tab === "tags";
  const nostrPosts = usePostSearch(isTagQuery ? "" : debounced, postsOn && !isPersonQuery);
  const bskyPosts = useBskyPostSearch(isTagQuery ? "" : debounced, postsOn && !isPersonQuery);
  // Bluesky results join RouGee + Nostr: every other Top result, merged by time in Latest.
  const posts = useMemo(
    () => ({
      top: interleave(nostrPosts.top, bskyPosts.top, 2),
      latest: [...nostrPosts.latest, ...bskyPosts.latest].sort((a, b) => toMs(b.created_at) - toMs(a.created_at)),
      tags: nostrPosts.tags,
      loading: nostrPosts.loading || bskyPosts.loading,
    }),
    [nostrPosts, bskyPosts],
  );
  const rougeNostrPeople = usePeopleSearch(debounced, authors, tab === "people" || tab === "top");
  // A RouGee address or Nostr key isn't a Bluesky search.
  const bskyPeople = useBskyPeopleSearch(
    /^rouge1/i.test(debounced) || nostrKeyFrom(debounced) ? "" : debounced,
    tab === "people" || tab === "top",
  );
  const people = {
    ...rougeNostrPeople,
    bsky: bskyPeople.people,
    loading: rougeNostrPeople.loading || (bskyPeople.loading && !rougeNostrPeople.rouge.length && !rougeNostrPeople.nostr.length),
  };

  const tabs: { id: SearchTab; label: string }[] = [
    { id: "top", label: t("search.top", "Top") },
    { id: "latest", label: t("search.latest", "Latest") },
    { id: "people", label: t("search.people", "People") },
    { id: "tags", label: t("search.tags", "Tags") },
  ];

  return (
    <div>
      <div className="sticky top-[calc(var(--top-bar-h)+4.25rem)] z-10 px-3 pb-2 pt-3 md:top-[4.25rem]">
        <div className="segmented">
          {tabs.map((x) => (
            <button
              key={x.id}
              onClick={() => setTab(x.id)}
              className={cn("segment", tab === x.id && "segment-active")}
            >
              {x.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "top" && (
        <div>
          {people.rouge.length + people.nostr.length + people.bsky.length > 0 && (
            <div className="space-y-3.5 border-b border-ink-border/60 px-4 pb-4 pt-2">
              {people.rouge.slice(0, 3).map((pk) => (
                <UserRow key={pk} pubkey={pk} />
              ))}
              {people.nostr.slice(0, Math.max(0, 3 - people.rouge.length)).map((p) => (
                <NostrPersonRow key={p.pubkey} person={p} />
              ))}
              {people.bsky
                .slice(0, Math.max(0, 3 - people.rouge.length - people.nostr.slice(0, 3).length))
                .map((p) => (
                  <BskyPersonRow key={p.did} person={p} />
                ))}
              <button
                onClick={() => setTab("people")}
                className="text-sm font-medium text-rouge-400 hover:text-rouge-300"
              >
                {t("search.allPeople", "See all people")}
              </button>
            </div>
          )}
          <PostResults posts={posts.top} loading={posts.loading} query={debounced} />
        </div>
      )}

      {tab === "latest" && <PostResults posts={posts.latest} loading={posts.loading} query={debounced} />}

      {tab === "people" && <PeopleResults query={query} people={people} />}

      {tab === "tags" && <TagResults query={debounced} related={posts.tags} />}
    </div>
  );
}

function PostResults({ posts: all, loading, query }: { posts: FeedPost[]; loading: boolean; query: string }) {
  const { t } = useTranslation();
  const hiddenFromExplore = useExploreFilter(all);
  const posts = all.filter((p) => !hiddenFromExplore(p));
  if (loading && posts.length === 0)
    return (
      <div className="py-10 text-center">
        <Loader2 className="mx-auto h-5 w-5 animate-spin text-ink-muted" />
        <p className="mt-2 text-xs text-ink-muted">{t("search.searching", "Searching public posts…")}</p>
      </div>
    );
  if (posts.length === 0)
    return (
      <p className="px-6 py-10 text-center text-sm text-ink-muted">
        {t("search.noPosts", "No posts found for “{{query}}”.", { query })}
      </p>
    );
  return <FeedList key={query} posts={posts} isLoading={false} />;
}

function PeopleResults({
  query,
  people,
}: {
  query: string;
  people: { rouge: string[]; nostr: NostrPerson[]; bsky: BskyPerson[]; loading: boolean };
}) {
  const { t } = useTranslation();
  const raw = query.trim();
  const looksLikeAddress = /^rouge1[0-9a-z]{6,}$/i.test(raw);
  const empty =
    !looksLikeAddress && !people.loading && !people.rouge.length && !people.nostr.length && !people.bsky.length;
  return (
    <div className="space-y-5 p-4">
      {looksLikeAddress && (
        <Link
          to={`/u/${raw}`}
          className="flex items-center gap-3 rounded-xl border border-ink-border bg-ink-soft px-3 py-3 hover:bg-white/5"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
            <ArrowRight className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold">{t("explore.openAccount")}</div>
            <div className="truncate font-mono text-xs text-ink-muted">{shortAddress(raw, 16, 8)}</div>
          </div>
        </Link>
      )}
      {people.rouge.length > 0 && (
        <section className="space-y-3.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            {t("search.onRougee", "On RouGee")}
          </h3>
          {people.rouge.map((pk) => (
            <UserRow key={pk} pubkey={pk} />
          ))}
        </section>
      )}
      {people.bsky.length > 0 && (
        <section className="space-y-3.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            {t("search.onBluesky", "On Bluesky")}
          </h3>
          {people.bsky.map((p) => (
            <BskyPersonRow key={p.did} person={p} />
          ))}
        </section>
      )}
      {people.nostr.length > 0 && (
        <section className="space-y-3.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            {t("search.onNostr", "On Nostr")}
          </h3>
          {people.nostr.map((p) => (
            <NostrPersonRow key={p.pubkey} person={p} />
          ))}
        </section>
      )}
      {people.loading && (
        <div className="py-6 text-center">
          <Loader2 className="mx-auto h-4 w-4 animate-spin text-ink-muted" />
        </div>
      )}
      {empty && (
        <p className="py-10 text-center text-sm text-ink-muted">{t("explore.noPeople", { query: raw })}</p>
      )}
    </div>
  );
}

function NostrPersonRow({ person }: { person: NostrPerson }) {
  const [broken, setBroken] = useState(false);
  const p = person.profile;
  const name = p.name || shortNpub(person.pubkey);
  return (
    <Link to={`/nostr/${person.pubkey}`} className="flex items-center gap-3">
      {p.picture && !broken ? (
        <img
          src={proxiedImage(p.picture, 40)}
          alt=""
          className="h-10 w-10 shrink-0 rounded-full bg-ink-soft object-cover"
          loading="lazy"
          onError={(e) => onProxyError(e.currentTarget, p.picture!) || setBroken(true)}
        />
      ) : (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink-soft text-sm font-semibold">
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{name}</div>
        <div className="truncate text-xs text-ink-muted">
          {p.nip05 ? p.nip05.replace(/^_@/, "") : shortNpub(person.pubkey)}
          {p.about ? ` · ${p.about}` : ""}
        </div>
      </div>
      <span className="shrink-0 rounded-full bg-[#8e44ad]/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#c39bd3]">
        Nostr
      </span>
    </Link>
  );
}

function TagResults({ query, related }: { query: string; related: string[] }) {
  const { t } = useTranslation();
  const words = queryWords(query);
  // One word (or #tag) → its feed; a phrase → its words as tags.
  const main = words.length === 1 ? words[0] : words.length > 1 ? words.join("") : "";
  const nostrHash = useHashtagFeed(main, !!main);
  const bskyHash = useBskyTag(main, !!main);
  const hash = useMemo(
    () => ({
      posts: [...nostrHash.posts, ...bskyHash.posts].sort((a, b) => toMs(b.created_at) - toMs(a.created_at)),
      loading: nostrHash.loading || bskyHash.isLoading,
    }),
    [nostrHash.posts, nostrHash.loading, bskyHash.posts, bskyHash.isLoading],
  );
  const chips = [...new Set([...(words.length > 1 ? words : []), ...related])].filter((x) => x !== main).slice(0, 14);
  return (
    <div className="space-y-4 p-4">
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {chips.map((c) => (
            <Link
              key={c}
              to={`/tag/${encodeURIComponent(c)}`}
              className="flex items-center gap-1 rounded-full bg-ink-soft px-3 py-1.5 text-sm hover:bg-white/10"
            >
              <Hash className="h-3.5 w-3.5 text-rouge-400" />
              {c}
            </Link>
          ))}
        </div>
      )}
      {main && (
        <div>
          <Link
            to={`/tag/${encodeURIComponent(main)}`}
            className="mb-2 flex items-center justify-between hover:opacity-90"
          >
            <span className="flex items-center gap-1.5 text-sm font-semibold">
              <Hash className="h-4 w-4 text-rouge-400" />
              {main}
            </span>
            {hash.posts.length > 0 && (
              <span className="text-xs font-medium text-ink-muted">
                {hash.posts.length}
                {hash.loading ? "+" : ""} posts
              </span>
            )}
          </Link>
          {hash.loading && hash.posts.length === 0 ? (
            <div className="py-6 text-center">
              <Loader2 className="mx-auto h-4 w-4 animate-spin text-ink-muted" />
            </div>
          ) : hash.posts.length > 0 ? (
            <div className="-mx-4">
              <FeedList key={main} posts={hash.posts} isLoading={false} />
            </div>
          ) : (
            <p className="py-4 text-center text-xs text-ink-muted">{t("explore.noTagPosts", { tag: main })}</p>
          )}
        </div>
      )}
    </div>
  );
}

function uniqueAuthors(posts: SocialPost[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of posts ?? []) {
    if (p.reply_to_id || !p.author_pubkey || seen.has(p.author_pubkey)) continue;
    seen.add(p.author_pubkey);
    out.push(p.author_pubkey);
    if (out.length >= 40) break;
  }
  return out;
}
