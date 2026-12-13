import { useMemo } from "react";
import { ReelList, useReelFeed, type FeedItem } from "@/pages/Reels";
import type { ReelOpen } from "@/lib/reelViewer";

const idOf = (x: FeedItem) => (x.type === "nostr" ? x.reel.id : x.post.id);

/** The viewer's reels: the tapped video first, then the For you reels. */
export default function ReelViewerFeed({
  open,
  active,
  onActive,
}: {
  open: ReelOpen;
  active: number;
  onActive: (i: number) => void;
}) {
  const { feed, profiles } = useReelFeed("foryou", true, active);
  const items = useMemo(() => {
    const first = idOf(open.item);
    return [open.item, ...feed.filter((x) => idOf(x) !== first)];
  }, [open.item, feed]);
  return (
    <ReelList feed={items} profiles={profiles} active={active} onActive={onActive} first={{ startAt: open.startAt }} />
  );
}
