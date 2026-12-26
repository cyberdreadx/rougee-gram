import { useQuery } from "@tanstack/react-query";
import { rc } from "@/lib/rouge";
import { knownKeyFor } from "@/lib/profile";
import { keyForAddress, resolveAddress } from "@/lib/format";

/**
 * Resolve a rouge1… address (or hex pubkey) to a full public key. A key passed
 * via router state, or one this device has already seen, needs no network call.
 *
 * The chain's own index only lists accounts that have made a transaction, so
 * many people who post aren't in it: they're looked for among recent posters.
 */
export function useResolvePubkey(input: string | undefined, knownPubkey?: string) {
  const known = knownPubkey ?? (input ? knownKeyFor(input) : undefined);
  return useQuery({
    queryKey: ["resolve", input],
    enabled: Boolean(input) && !known,
    initialData: known ? { publicKey: known } : undefined,
    queryFn: async () => {
      const res = (await rc().resolveAddress(input as string)) as { publicKey?: string };
      return { publicKey: res.publicKey || (await findPoster(input as string)) || "" };
    },
    // A key never changes; "not found" can, once they post.
    staleTime: (q) => (q.state.data?.publicKey ? Infinity : 30_000),
  });
}

const PAGE = 100;
const MAX_POSTS = 500;

/** Look for the address among the authors of recent posts. */
async function findPoster(address: string): Promise<string | undefined> {
  if (!address.startsWith("rouge1")) return undefined;
  for (let offset = 0; offset < MAX_POSTS; offset += PAGE) {
    const posts = await rc().social.getGlobalTimeline(PAGE, offset);
    await Promise.all([...new Set(posts.map((p) => p.author_pubkey))].map((k) => resolveAddress(k)));
    const key = keyForAddress(address);
    if (key) return key;
    if (posts.length < PAGE) break;
  }
  return undefined;
}
