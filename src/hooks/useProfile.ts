import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { sealNostrKey } from "@/lib/nostrVault";
import { getSigner } from "@/lib/nostrAuth";
import { getProfile, invalidateProfile, savedProfile, type Profile } from "@/lib/profile";
import { useAuth } from "@/store/auth";
import { encodeProfile, EXPLORE_HIDDEN_MAX, MATURE_MAX, PINNED_MAX, POST_BODY_LIMIT, type ProfileLink } from "@/lib/envelope";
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
  /** Keep all posts out of Explore. Omitted = keep the current setting. */
  noExplore?: boolean;
  /** Post ids kept out of Explore. Omitted = keep the current list. */
  exploreHidden?: string[];
  /** Posts marked mature. Omitted = keep the current list. */
  matureIds?: string[];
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
      // Explore visibility rides along every profile edit: keep the current
      // values unless this update changes them.
      const cur =
        update.noExplore === undefined || update.exploreHidden === undefined || update.matureIds === undefined
          ? (client.getQueryData<Profile>(["profile", publicKey]) ?? (await getProfile(publicKey).catch(() => undefined)))
          : undefined;
      const fields = {
        nx: update.noExplore ?? cur?.noExplore ?? false,
        hx: (update.exploreHidden ?? cur?.exploreHidden ?? []).slice(0, EXPLORE_HIDDEN_MAX),
        mt: update.matureIds ?? cur?.matureIds ?? [],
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
      // Over the on-chain size limit: shorten the hidden-from-Explore list
      // (oldest first) before ever dropping the Nostr key backup.
      while (body.length > POST_BODY_LIMIT && fields.hx.length) {
        fields.hx = fields.hx.slice(0, -1);
        body = encodeProfile(fields);
      }
      // Mature marks are never dropped silently: refuse one that won't fit.
      if (update.matureIds?.length && body.length > POST_BODY_LIMIT)
        throw new Error("Your profile is full, so this mark can't be saved. Delete the post and share it again as mature.");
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
      syncBskyProfile(address || "anon", { name: update.name, bio: update.bio, avatarRef: update.avatarRef, bannerRef: update.bannerRef }).catch(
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

/**
 * Explore visibility for your own posts: hide everything (account switch) or
 * individual posts. Stored in the profile, so every viewer's app respects it.
 */
/** Mark your own posts mature (18+) after posting, stored in your profile. */
export function useMatureMarks() {
  const me = useMyProfile();
  const update = useUpdateProfile();
  const ids = me?.matureIds ?? [];
  return {
    loaded: !!me,
    busy: update.isPending,
    isMarked: (postId: string) => ids.includes(postId),
    set: async (postId: string, on: boolean) => {
      if (!me) throw new Error("Your profile isn't loaded yet. Try again in a moment.");
      if (on && ids.length >= MATURE_MAX)
        throw new Error(`You can mark up to ${MATURE_MAX} older posts. Delete this one and share it again as mature.`);
      const rest = ids.filter((id) => id !== postId);
      await update.mutateAsync({
        name: me.name,
        bio: me.bio,
        avatarRef: me.avatarRef,
        bannerRef: me.bannerRef,
        bannerPos: me.bannerPos,
        links: me.links,
        vfy: me.vfy,
        pins: me.pins,
        subPrice: me.subPrice,
        matureIds: on ? [postId, ...rest] : rest,
      });
    },
  };
}

export function useExploreVisibility() {
  const me = useMyProfile();
  const update = useUpdateProfile();
  const hidden = me?.exploreHidden ?? [];

  const save = async (patch: { noExplore?: boolean; exploreHidden?: string[] }) => {
    if (!me) throw new Error("Your profile isn't loaded yet — try again in a moment.");
    await update.mutateAsync({
      name: me.name,
      bio: me.bio,
      avatarRef: me.avatarRef,
      bannerRef: me.bannerRef,
      bannerPos: me.bannerPos,
      links: me.links,
      vfy: me.vfy,
      pins: me.pins,
      subPrice: me.subPrice,
      noExplore: patch.noExplore ?? me.noExplore,
      exploreHidden: patch.exploreHidden ?? hidden,
    });
  };

  return {
    loaded: !!me,
    busy: update.isPending,
    noExplore: me?.noExplore ?? false,
    setNoExplore: (on: boolean) => save({ noExplore: on }),
    isHidden: (postId: string) => hidden.includes(postId),
    hide: async (postId: string) => {
      if (hidden.includes(postId)) return;
      if (hidden.length >= EXPLORE_HIDDEN_MAX)
        throw new Error(
          `You can hide up to ${EXPLORE_HIDDEN_MAX} posts one by one — or turn on "Hide my posts from Explore" in Settings.`,
        );
      await save({ exploreHidden: [postId, ...hidden] });
    },
    unhide: (postId: string) => save({ exploreHidden: hidden.filter((id) => id !== postId) }),
  };
}
