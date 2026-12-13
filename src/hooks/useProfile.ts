import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { sealNostrKey } from "@/lib/nostrVault";
import { getSigner } from "@/lib/nostrAuth";
import { getProfile, invalidateProfile, savedProfile, type Profile } from "@/lib/profile";
import { useAuth } from "@/store/auth";
import { encodeProfile, PINNED_MAX, POST_BODY_LIMIT, type ProfileLink } from "@/lib/envelope";
import { invalidateFeeds } from "./useSocial";
import { mirrorProfileToNostr, getMirrorPref } from "@/lib/nostrMirror";
import { syncBskyProfile } from "@/lib/bskyAuto";
import * as write from "@/lib/write";

export function useProfile(pubkey: string | undefined) {
  const { publicKey } = useAuth();
  return useQuery({
    queryKey: ["profile", pubkey],
    enabled: Boolean(pubkey),
    queryFn: () => getProfile(pubkey as string),
    staleTime: 60_000,
    // Others' last-known name/avatar from this device paints at once while
    // the chain copy loads (not your own — Settings needs it exact).
    placeholderData: () =>
      pubkey && pubkey !== publicKey ? savedProfile(pubkey) : undefined,
  });
}

/** Convenience accessor for the signed-in user's profile (undefined until loaded). */
export function useMyProfile(): Profile | undefined {
  const { publicKey } = useAuth();
  const { data } = useProfile(publicKey || undefined);
  return data;
}

export interface ProfileUpdate {
  name: string;
  bio: string;
  avatarRef: string;
  bannerRef?: string;
  /** Cover vertical framing (object-position Y %, 50 = center). */
  bannerPos?: number;
  links: ProfileLink[];
  /** Verified attestation to preserve across edits (empty string clears it). */
  vfy?: string;
  /** Pinned post ids to preserve/update across edits. */
  pins?: string[];
  /** Monthly subscription price in XRGE (0 disables creator subscriptions). */
  subPrice?: number;
}

/** Publishes a `profile`-type post that becomes the user's current profile. */
export function useUpdateProfile() {
  const { wallet, publicKey, isExtensionWallet, address } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (update: ProfileUpdate) => {
      if (!wallet) throw new Error("Locked");
      // Link this account's Nostr key in the profile (unless Nostr is off).
      const np = getMirrorPref()
        ? await getSigner(address || "anon")
            .then((s) => s.pubkey)
            .catch(() => undefined)
        : undefined;
      // Encrypted backup of the Nostr key, so it survives new devices.
      const nk = np
        ? await sealNostrKey(address || "anon", { wallet, isExtensionWallet })
        : undefined;
      const fields = {
        np,
        nk,
        name: update.name.trim() || undefined,
        bio: update.bio.trim() || undefined,
        avatar: update.avatarRef || undefined,
        banner: update.bannerRef || undefined,
        bpos: update.bannerPos,
        links: update.links.length ? update.links : undefined,
        vfy: update.vfy || undefined,
        pins: update.pins?.length ? update.pins : undefined,
        sub: update.subPrice && update.subPrice > 0 ? update.subPrice : undefined,
      };
      let body = encodeProfile(fields);
      // Never let the backup push the profile over the on-chain size limit.
      if (body.length > POST_BODY_LIMIT && fields.nk) body = encodeProfile({ ...fields, nk: undefined });
      const res = await write.createPost({ wallet, publicKey, isExtensionWallet }, body);
      if (!res.success) throw new Error(res.error || "Failed to save profile");
      return res;
    },
    onSuccess: (_data, update) => {
      invalidateProfile(publicKey);
      client.invalidateQueries({ queryKey: ["profile", publicKey] });
      invalidateFeeds(client, publicKey);
      // Keep the Nostr (kind-0) profile in sync — name, bio, avatar AND cover —
      // when the user hasn't opted out of Nostr. No-op for extension keys.
      if (getMirrorPref()) {
        mirrorProfileToNostr(address || "anon", {
          name: update.name,
          bio: update.bio,
          avatarRef: update.avatarRef,
          bannerRef: update.bannerRef,
        }).catch(() => {});
      }
      // …and the automatic Bluesky account's profile (no-op otherwise).
      syncBskyProfile(address || "anon", { name: update.name, bio: update.bio, avatarRef: update.avatarRef }).catch(
        () => {},
      );
    },
  });
}

/**
 * Pin / unpin your own posts (max PINNED_MAX). Pins live in the profile envelope,
 * so a change re-publishes the profile — preserving its other fields. Editing
 * requires your current profile to be loaded (useMyProfile).
 */
export function usePinPost() {
  const me = useMyProfile();
  const update = useUpdateProfile();
  const pins = me?.pins ?? [];

  const save = async (next: string[]) => {
    if (!me) throw new Error("Your profile isn't loaded yet — try again in a moment.");
    await update.mutateAsync({
      name: me.name,
      bio: me.bio,
      avatarRef: me.avatarRef,
      bannerRef: me.bannerRef,
      bannerPos: me.bannerPos,
      links: me.links,
      vfy: me.vfy,
      pins: next,
      subPrice: me.subPrice,
    });
  };

  return {
    pins,
    busy: update.isPending,
    isPinned: (postId: string) => pins.includes(postId),
    pin: async (postId: string) => {
      if (pins.includes(postId)) return;
      if (pins.length >= PINNED_MAX) {
        throw new Error(`You can pin up to ${PINNED_MAX} posts — unpin one first.`);
      }
      await save([postId, ...pins]); // newest pin shown first
    },
    unpin: async (postId: string) => {
      if (!pins.includes(postId)) return;
      await save(pins.filter((id) => id !== postId));
    },
  };
}
