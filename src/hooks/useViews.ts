import { useEffect, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getConfig } from "@/lib/config";
import { getViewCount, markWatched, recordView } from "@/lib/views";

const viewsKey = (postId: string) => ["views", postId, getConfig().network] as const;

/** A post's view count (null while unknown / counter unavailable). */
export function useViewCount(postId: string | undefined) {
  return useQuery({
    queryKey: viewsKey(postId ?? ""),
    enabled: !!postId,
    staleTime: 60_000,
    queryFn: () => getViewCount(postId as string),
  });
}

/** Counts a view once the video has really played for ~2 seconds. */
export function useTrackView(videoRef: RefObject<HTMLVideoElement | null>, postId: string | undefined) {
  const client = useQueryClient();
  useEffect(() => {
    if (!postId) return;
    let played = 0;
    let last = -1;
    const id = window.setInterval(() => {
      const v = videoRef.current;
      if (!v || v.paused || v.readyState < 3) return;
      if (last >= 0 && v.currentTime !== last) played += 0.5;
      last = v.currentTime;
      if (played >= 2) {
        window.clearInterval(id);
        markWatched(postId);
        void recordView(postId).then((counted) => {
          if (!counted) return;
          client.setQueryData<number | null>(viewsKey(postId), (n) => (n == null ? 1 : n + 1));
        });
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [postId, videoRef, client]);
}
