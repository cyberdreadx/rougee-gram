import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/store/auth";
import { fetchMember, inviter, invitesEnabled, joinMembers, noteInviter } from "@/lib/invites";
import { useMyUsername } from "./useUsername";

const key = (pubkey: string) => ["member", pubkey];

/** Someone's founding number and invite count. */
export function useMember(pubkey: string | undefined) {
  return useQuery({
    queryKey: key(pubkey ?? ""),
    enabled: !!pubkey && invitesEnabled(),
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: () => fetchMember(pubkey!),
  });
}

/** Remembers whose link brought you here, and joins once you have a username. */
export function useMembership(status: string) {
  const { search } = useLocation();
  const { wallet, publicKey, isExtensionWallet } = useAuth();
  const { data: username } = useMyUsername();
  const client = useQueryClient();
  // Only people without an account yet were invited by that link. During render,
  // since the next screen may redirect and drop ?ref before effects run.
  if (status === "onboarding" && search.includes("ref=")) noteInviter(search);
  // Connected wallets would have to approve a signature, so they're left out.
  const can = status === "ready" && !!wallet && !isExtensionWallet && !!username && invitesEnabled();
  const { data: me } = useMember(can ? publicKey : undefined);

  useEffect(() => {
    if (!can || !wallet || !me || me.n !== null) return;
    joinMembers(wallet, inviter())
      .then((m) => client.setQueryData(key(publicKey), m))
      .catch(() => {}); // tried again next time the app opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [can, publicKey, me?.n]);
}

export function useNameInviter() {
  const { wallet, publicKey } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      if (!wallet) throw new Error("Locked");
      return joinMembers(wallet, name);
    },
    onSuccess: (m) => client.setQueryData(key(publicKey), m),
  });
}
