import { useEffect, useMemo, useRef, useState } from "react";
import { ReelList, useReelFeed, type FeedItem } from "@/pages/Reels";
import type { ReelOpen } from "@/lib/reelViewer";

const idOf = (x: FeedItem) => (x.type === "rouge" ? x.post.id : x.reel.id);

/** Ask the list for more when this few of its reels are left. */
const AHEAD = 3;
/** Give up on finding more videos in it after this long without any (ms). */
const PATIENCE = 20_000;

/**
 * The viewer's reels: the tapped video, then the rest of the list it came from
 * (fetching more of it as you go), then the ones above it, then For you.
 */
export default function ReelViewerFeed({
  open,
  active,
  onActive,
}: {
  open: ReelOpen;
  active: number;
  onActive: (i: number) => void;
}) {
  const { item, source } = open;
  const id = idOf(item);
  const [queue, setQueue] = useState<FeedItem[]>(() => source?.after(id) ?? []);
  // Once the list has ended, what follows is fixed.
  const [ended, setEnded] = useState(() => !source?.hasMore());

  useEffect(() => {
    if (!source || ended) return;
    const update = () => {
      setQueue((cur) => {
        const have = new Set([id, ...cur.map(idOf)]);
        const add = source.after(id).filter((x) => !have.has(idOf(x)));
        return add.length ? [...cur, ...add] : cur;
      });
      if (!source.hasMore()) setEnded(true);
    };
    update();
    return source.subscribe(update);
  }, [source, id, ended]);

  const low = !ended && active > queue.length - AHEAD;
  const since = useRef(0);
  useEffect(() => {
    if (!low || !source) return;
    since.current = Date.now();
    const ask = () => (Date.now() - since.current > PATIENCE ? setEnded(true) : source.loadMore());
    ask();
    const timer = window.setInterval(ask, 500);
    return () => window.clearInterval(timer);
  }, [low, source, queue.length]);

  const { feed, profiles } = useReelFeed("foryou", true, Math.max(0, active - queue.length));
  const above = useMemo(() => (ended && source ? source.above(id) : []), [ended, source, id]);
  const items = useMemo(() => {
    const seen = new Set<string>();
    return [item, ...queue, ...(ended ? [...above, ...feed] : [])].filter((x) => !seen.has(idOf(x)) && seen.add(idOf(x)));
  }, [item, queue, ended, above, feed]);
  return (
    <ReelList feed={items} profiles={profiles} active={active} onActive={onActive} first={{ startAt: open.startAt }} />
  );
}
