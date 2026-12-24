import { useEffect, useRef } from "react";
import { useAuth } from "@/store/auth";
import { useMyProfile } from "@/hooks/useProfile";
import { useMyUsername } from "@/hooks/useUsername";
import { getSigner, ensureNostrProfile } from "@/lib/nostrAuth";
import { getMirrorPref, resumeNostrShares } from "@/lib/nostrMirror";
import { resolveMediaUrl } from "@/lib/media";
import { repairBskyAvatar, ensureBlueskyAccount, syncBskyHandle } from "@/lib/bskyAuto";
import { refreshSessionProfile } from "@/lib/bsky";

/**
 * "Sign up once, be everywhere": shortly after a RouGee account is unlocked,
 * make sure it also exists on Nostr (a published profile for its key) and on
 * Bluesky (an automatic @name.rougee.app account, when RouGee's Bluesky server
 * is configured). Both are idempotent and best-effort; nothing blocks the UI.
 */
export function useAutoIdentity(enabled: boolean) {
  const { wallet, publicKey, isExtensionWallet, address } = useAuth();
  const profile = useMyProfile();
  const { data: username, isFetched } = useMyUsername();
  const owner = address || "anon";
  // Read the latest profile/username when the timer fires (they often load or
  // get set during onboarding just after unlock).
  const latest = useRef({ profile, username });
  latest.current = { profile, username };

  useEffect(() => {
    if (!enabled || !publicKey || !isFetched) return;
    const t = window.setTimeout(() => {
      const { profile, username } = latest.current;
      // Nostr: the key exists from sign-up; publish its profile so the account
      // is a real, findable identity right away (once per key).
      if (getMirrorPref()) {
        void (async () => {
          const signer = await getSigner(owner);
          const pic = profile?.avatarRef ? await resolveMediaUrl(profile.avatarRef).catch(() => null) : null;
          await ensureNostrProfile(signer, {
            name: profile?.name?.trim() || username || undefined,
            picture: pic && /^https:\/\//.test(pic) ? pic : undefined,
          });
        })().catch(() => {});
        // Videos whose Nostr copy was still being made when the app closed.
        void resumeNostrShares(owner).catch(() => {});
      }
      // Bluesky: sign in to (or create) the automatic account.
      ensureBlueskyAccount({
        owner,
        wallet,
        isExtensionWallet,
        username,
        profile: profile ? { name: profile.name, bio: profile.bio, avatarRef: profile.avatarRef, bannerRef: profile.bannerRef } : { name: username ?? undefined },
      })
        // Pick up the account's avatar and name for the saved session.
        .then(() => refreshSessionProfile(owner))
        // Pictures that Bluesky refused earlier (WebP) get sent again as JPEG.
        .then(() =>
          repairBskyAvatar(owner, profile ? { name: profile.name, bio: profile.bio, avatarRef: profile.avatarRef, bannerRef: profile.bannerRef } : undefined),
        )
        .catch((e) => console.warn("[bsky] auto account:", e));
    }, 4000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, publicKey, isFetched]);

  // A username claimed later renames the Bluesky handle to match.
  useEffect(() => {
    if (enabled && username) syncBskyHandle(owner, username).catch(() => {});
  }, [enabled, owner, username]);
}
