import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Cloud } from "lucide-react";
import * as bsky from "@/lib/bsky";
import type { BskyPerson } from "@/hooks/useBskyFeed";
import { useAuth } from "@/store/auth";
import { cn } from "@/lib/utils";
import { useToast } from "./Toast";
import Avatar from "./Avatar";
import { ConnectBskyPrompt } from "./BskyReelItem";

/** A Bluesky account in search results, with a Follow button. */
export default function BskyPersonRow({ person }: { person: BskyPerson }) {
  const { address } = useAuth();
  const owner = address || "anon";
  const session = bsky.useBskySession(owner);
  const { toast } = useToast();
  const [following, setFollowing] = useState<string | undefined>(person.viewer?.following);
  useEffect(() => setFollowing(person.viewer?.following), [person.viewer?.following]);
  const [connect, setConnect] = useState(false);
  const name = person.displayName?.trim() || person.handle;
  const url = bsky.bskyProfileRoute(person);

  const toggle = async () => {
    if (!session) return setConnect(true);
    if (following === "pending") return;
    if (following) {
      const uri = following;
      setFollowing(undefined);
      bsky.unfollow(owner, uri).catch(() => setFollowing(uri));
      return;
    }
    setFollowing("pending");
    try {
      const r = await bsky.follow(owner, person.did);
      setFollowing(r.uri);
      toast(`Following @${person.handle}`, "success");
    } catch (e) {
      setFollowing(undefined);
      toast((e as Error).message || "Couldn't follow", "error");
    }
  };

  return (
    <div className="flex items-center gap-3">
      <Link to={url} className="shrink-0">
        <Avatar refUri={person.avatar} seed={person.did} name={name} size={40} />
      </Link>
      <Link to={url} className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-semibold">{name}</span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-sky-500/15 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-sky-300">
            <Cloud className="h-2.5 w-2.5" /> Bluesky
          </span>
        </div>
        <div className="truncate text-xs text-ink-muted">
          @{person.handle}
          {person.description ? ` · ${person.description}` : ""}
        </div>
      </Link>
      {session?.did !== person.did && (
        <button
          onClick={toggle}
          disabled={following === "pending"}
          className={cn(
            "shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition disabled:opacity-60",
            following ? "border border-ink-border text-ink-muted" : "bg-sky-600 text-white hover:bg-sky-500",
          )}
        >
          {following ? "Following" : "Follow"}
        </button>
      )}
      {connect && <ConnectBskyPrompt what="follow people on Bluesky" onClose={() => setConnect(false)} />}
    </div>
  );
}
