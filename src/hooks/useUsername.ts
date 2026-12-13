import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { syncBskyHandle } from "@/lib/bskyAuto";
import { useAuth } from "@/store/auth";
import {
  reverseUsername,
  registerUsername,
  releaseUsername,
} from "@/lib/username";
import { indexUsername } from "@/lib/directory";
import { requestFaucet } from "@/lib/rouge";

function needsFunds(error?: string): boolean {
  const e = (error ?? "").toLowerCase();
  return /balance|fund|insufficient|fee/.test(e);
}

const usernameKey = (pubkey: string) => ["username", pubkey] as const;

/** The @handle owned by a public key (null if none). Cached across the app. */
export function useUsername(pubkey: string | undefined) {
  return useQuery({
    queryKey: usernameKey(pubkey ?? ""),
    enabled: Boolean(pubkey),
    staleTime: 5 * 60_000,
    queryFn: () => reverseUsername(pubkey as string),
  });
}

/** The signed-in wallet's own @handle. */
export function useMyUsername() {
  const { publicKey } = useAuth();
  return useUsername(publicKey || undefined);
}

export function useRegisterUsername() {
  const { wallet, publicKey, isExtensionWallet, address } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      if (!wallet) throw new Error("Locked");
      const writer = { wallet, publicKey, isExtensionWallet };
      let res = await registerUsername(writer, name);
      // Brand-new account with no XRGE for the fee: top up from the faucet once
      // and retry (same as posting).
      if (!res.success && needsFunds(res.error) && !isExtensionWallet) {
        await requestFaucet(wallet);
        res = await registerUsername(writer, name);
      }
      if (!res.success) throw new Error(friendlyError(res.error) || "Couldn't claim that username.");
      return res;
    },
    onSuccess: (_res, name) => {
      indexUsername(name); // add to the @mention search directory immediately
      syncBskyHandle(address || "anon", name).catch(() => {}); // @name.rougee.app on Bluesky
      client.invalidateQueries({ queryKey: usernameKey(publicKey) });
    },
  });
}

export function useReleaseUsername() {
  const { wallet, publicKey, isExtensionWallet } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      if (!wallet) throw new Error("Locked");
      const res = await releaseUsername({ wallet, publicKey, isExtensionWallet }, name);
      if (!res.success) throw new Error(res.error || "Couldn't release that username.");
      return res;
    },
    onSuccess: () => {
      client.invalidateQueries({ queryKey: usernameKey(publicKey) });
    },
  });
}

/** "POST /v2/names/register failed: 409 Conflict {"error":"Name taken"}" → "Name taken". */
function friendlyError(raw: string | undefined): string | undefined {
  if (!raw) return raw;
  const json = raw.slice(raw.indexOf("{"));
  try {
    const msg = (JSON.parse(json) as { error?: string }).error;
    if (msg) return msg;
  } catch {
    /* not JSON */
  }
  return raw.replace(/^(GET|POST)\s+\S+\s+failed:\s*/i, "");
}
