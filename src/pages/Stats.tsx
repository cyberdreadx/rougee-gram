import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Eye, FileText, Heart, Loader2, MessageCircle, Play, Repeat2 } from "lucide-react";
import MediaImage from "@/components/MediaImage";
import { ShowOnScroll } from "@/components/ShowOnScroll";
import { useActivityTotals } from "@/hooks/useActivityTotals";
import { useCreatorStats, type PostStat } from "@/hooks/useCreatorStats";
import { followerChange, followerHistory } from "@/lib/followerHistory";
import { formatCount, timeAgo } from "@/lib/format";
import { displayWidth } from "@/lib/media";
import { cn } from "@/lib/utils";
import { useAuth } from "@/store/auth";

const PERIODS = [
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "All", days: null },
] as const;
const SORTS = [
  { key: "likes", label: "Likes" },
  { key: "views", label: "Views" },
  { key: "comments", label: "Comments" },
] as const;
type Sort = (typeof SORTS)[number]["key"];

const signed = (n: number) => (n > 0 ? `+${formatCount(n)}` : n < 0 ? `−${formatCount(-n)}` : "0");
const prettyDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** How your posts are doing, across RouGee, Nostr and Bluesky. Only you see this. */
export default function Stats() {
  const navigate = useNavigate();
  const { publicKey } = useAuth();
  const { data, isLoading, isError } = useCreatorStats();
  const { followers } = useActivityTotals();
  const [days, setDays] = useState<number | null>(30);
  const [sort, setSort] = useState<Sort>("likes");

  const posts = useMemo(() => {
    const from = days === null ? 0 : Date.now() - days * 86_400_000;
    return (data ?? [])
      .filter((p) => p.at >= from && (sort !== "views" || p.views !== null))
      .sort((a, b) => (b[sort] ?? 0) - (a[sort] ?? 0) || b.at - a.at);
  }, [data, days, sort]);
  const inPeriod = useMemo(() => {
    const from = days === null ? 0 : Date.now() - days * 86_400_000;
    return (data ?? []).filter((p) => p.at >= from);
  }, [data, days]);
  const sum = (k: "views" | "likes" | "comments" | "reposts") => inPeriod.reduce((n, p) => n + (p[k] ?? 0), 0);
  const change = followerChange(followerHistory(publicKey.slice(0, 16)), days);
  const gained = change?.parts.reduce((n, p) => n + p.value, 0) ?? 0;

  return (
    <div>
      <header className="sticky top-[var(--top-bar-h)] z-20 flex items-center gap-3 border-b border-white/[0.06] bg-ink/90 px-3 py-3 backdrop-blur before:absolute before:inset-x-0 before:bottom-full before:h-[var(--top-bar-h)] before:bg-ink md:top-0 md:before:hidden">
        <button className="btn-ghost h-9 w-9 p-0" onClick={() => navigate(-1)} aria-label="Back">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div>
          <h1 className="text-base font-semibold">Your stats</h1>
          <p className="text-xs text-ink-muted">Only you can see this</p>
        </div>
      </header>

      <div className="space-y-4 p-4">
        <Tabs options={PERIODS.map((p) => ({ label: p.label, value: p.days }))} value={days} onChange={setDays} />

        <div className="card p-4" data-testid="stats-followers">
          <p className="text-xs text-ink-muted">Followers</p>
          <p className="mt-0.5 text-2xl font-bold">
            {formatCount(followers.value)}
            {change && (
              <span className={cn("ml-2 text-sm font-semibold", gained > 0 ? "text-emerald-400" : "text-ink-muted")}>{signed(gained)}</span>
            )}
          </p>
          <p className="mt-1 text-xs text-ink-muted">
            {change
              ? `${change.parts.map((p) => `${p.name} ${signed(p.value)}`).join(" · ")} since ${prettyDay(change.since)}`
              : `${followers.parts.map((p) => `${p.name} ${formatCount(p.value)}`).join(" · ")}. Changes show from tomorrow, counted on this device.`}
          </p>
        </div>

        <div className="grid grid-cols-4 gap-2" data-testid="stats-sums">
          <Sum icon={<Eye className="h-4 w-4" />} label="Views" value={sum("views")} />
          <Sum icon={<Heart className="h-4 w-4" />} label="Likes" value={sum("likes")} />
          <Sum icon={<MessageCircle className="h-4 w-4" />} label="Comments" value={sum("comments")} />
          <Sum icon={<Repeat2 className="h-4 w-4" />} label="Reposts" value={sum("reposts")} />
        </div>
        <p className="text-xs text-ink-muted">
          For posts made in this period, up to your last 100 on each network. Views are counted for videos on RouGee.
        </p>

        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Top posts</h2>
          <Tabs small options={SORTS.map((s) => ({ label: s.label, value: s.key }))} value={sort} onChange={setSort} />
        </div>
      </div>

      {isLoading ? (
        <Loader2 className="mx-auto my-10 h-5 w-5 animate-spin text-ink-muted" />
      ) : isError ? (
        <p className="px-6 py-10 text-center text-sm text-ink-muted">Couldn't load your stats. Pull down to try again.</p>
      ) : posts.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-ink-muted">Nothing posted in this period yet.</p>
      ) : (
        <div className="divide-y divide-ink-border/60 pb-4">
          <ShowOnScroll items={posts} render={(p) => <Row key={p.id} post={p} />} />
        </div>
      )}
    </div>
  );
}

function Tabs<T extends string | number | null>({
  options,
  value,
  onChange,
  small,
}: {
  options: { label: string; value: T }[];
  value: T;
  onChange: (v: T) => void;
  small?: boolean;
}) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button
          key={o.label}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn("segment", small && "px-2.5 py-1 text-xs", o.value === value && "segment-active")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Sum({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <div className="card flex flex-col items-center gap-0.5 py-3">
      <span className="text-rouge-400">{icon}</span>
      <span className="text-base font-bold">{formatCount(value)}</span>
      <span className="text-[11px] text-ink-muted">{label}</span>
    </div>
  );
}

function Row({ post: p }: { post: PostStat }) {
  return (
    <Link to={p.route} className="flex items-center gap-3 px-4 py-3 hover:bg-white/5" data-testid="stat-row">
      <span className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-ink-soft">
        {!p.thumb && !p.video && <FileText className="h-5 w-5 text-ink-muted" />}
        {p.thumb && <MediaImage refUri={p.thumb} width={displayWidth(56)} alt="" className="h-full w-full object-cover" />}
        {p.video && <Play className="absolute h-4 w-4 fill-white text-white drop-shadow" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm">{p.text.replace(/\s+/g, " ").trim() || (p.video ? "Video" : p.thumb ? "Photo" : "Post")}</span>
        <span className="mt-1 flex gap-3 text-xs text-ink-muted">
          {p.views !== null && <Num icon={<Eye className="h-3.5 w-3.5" />} n={p.views} label="views" />}
          <Num icon={<Heart className="h-3.5 w-3.5" />} n={p.likes} label="likes" />
          <Num icon={<MessageCircle className="h-3.5 w-3.5" />} n={p.comments} label="comments" />
          <Num icon={<Repeat2 className="h-3.5 w-3.5" />} n={p.reposts} label="reposts" />
        </span>
        <span className="mt-0.5 block text-[11px] text-ink-muted">
          {p.nets.join(" · ")} · {timeAgo(Math.floor(p.at / 1000))}
        </span>
      </span>
    </Link>
  );
}

function Num({ icon, n, label }: { icon: React.ReactNode; n: number; label: string }) {
  return (
    <span className="inline-flex items-center gap-1" aria-label={`${n} ${label}`}>
      {icon}
      {formatCount(n)}
    </span>
  );
}
