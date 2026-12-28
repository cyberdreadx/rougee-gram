import { useMemo } from "react";
import { ReelList, useReelFeed, type FeedItem } from "@/pages/Reels";
import type { ReelOpen } from "@/lib/reelViewer";

const idOf = (x: FeedItem) => (x.type === "rouge" ? x.post.id : x.reel.id);

/** The viewer's reels: the tapped video, the rest of the list it came from, then the For you reels. */
export default function ReelViewerFeed({
  open,
  active,
  onActive,
}: {
  open: ReelOpen;
  active: number;
  onActive: (i: number) => void;
}) {
  const { feed, profiles } = useReelFeed("foryou", true, Math.max(0, active - (open.queue?.length ?? 0)));
  const items = useMemo(() => {
    const seen = new Set<string>();
    return [open.item, ...(open.queue ?? []), ...feed].filter((x) => !seen.has(idOf(x)) && seen.add(idOf(x)));
  }, [open.item, open.queue, feed]);
  return (
    <ReelList feed={items} profiles={profiles} active={active} onActive={onActive} first={{ startAt: open.startAt }} />
  );
}
