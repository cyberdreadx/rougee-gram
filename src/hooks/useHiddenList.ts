import { useQuery } from "@tanstack/react-query";
import { EMPTY_HIDDEN, fetchHidden, moderationEnabled } from "@/lib/moderation";

/** Posts/accounts a moderator hid for everyone. Refreshed every few minutes. */
export function useHiddenList() {
  const q = useQuery({
    queryKey: ["moderation-hidden"],
    queryFn: fetchHidden,
    enabled: moderationEnabled(),
    staleTime: 2 * 60_000,
    refetchInterval: 5 * 60_000,
    retry: 1,
  });
  return q.data ?? EMPTY_HIDDEN;
}
