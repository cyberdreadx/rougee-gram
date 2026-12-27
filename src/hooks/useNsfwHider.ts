import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/store/auth";
import { setNsfwOwner, useAdultMode } from "@/lib/contentPrefs";
import { isNativeIOS } from "@/lib/native";
import { isNsfwPost, type AnyPost } from "@/lib/nsfw";
import { marksVersion, isMarkedNsfw, subscribeMarks } from "@/lib/nsfwMarks";
import { readIphoneNsfw } from "@/lib/nsfwSync";
import { getProfile, matureVersion, subscribeMature } from "@/lib/profile";
import { decodeBody } from "@/lib/envelope";
import { useHiddenList } from "./useHiddenList";
import { useGlobalTimeline } from "./useSocial";

/**
 * Which posts are left out entirely because they're NSFW: none, except in the
 * iPhone app until the account turns NSFW on at rougee.app. Your own posts
 * stay (behind their cover), so you can still manage them.
 */
export function useNsfwHider() {
  const mode = useAdultMode();
  const { publicKey } = useAuth();
  const { mature } = useHiddenList();
  const marks = useSyncExternalStore(subscribeMarks, marksVersion);
  const authors = useSyncExternalStore(subscribeMature, matureVersion);
  return useMemo(() => {
    const active = mode === "hide";
    const marked = (id: string) => mature.has(id) || isMarkedNsfw(id);
    return {
      active,
      marked,
      hidesNsfw: (p: AnyPost) => active && !(publicKey && p.author_pubkey === publicKey) && isNsfwPost(p, marked),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, publicKey, mature, marks, authors]);
}

/** Runs once per app: whose NSFW setting applies, and keeping it up to date. */
export function useNsfwSync(address: string | undefined | null, unlocked: boolean) {
  useEffect(() => {
    setNsfwOwner(unlocked && address ? address : null);
  }, [address, unlocked]);

  // The website may have changed it since: look again whenever the app opens.
  useEffect(() => {
    if (!isNativeIOS || !address || !unlocked) return;
    const read = () => document.visibilityState === "visible" && void readIphoneNsfw(address);
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [address, unlocked]);

  // Posts marked NSFW after posting are listed in their author's profile, so
  // load those early and the posts never reach the screen.
  const hiding = useAdultMode() === "hide";
  const { data: posts } = useGlobalTimeline();
  const client = useQueryClient();
  useEffect(() => {
    if (!hiding || !posts) return;
    const authors = new Set<string>();
    for (const p of posts) {
      const k = decodeBody(p.body).kind;
      if (k === "photo" || k === "video" || k === "carousel" || k === "story") authors.add(p.author_pubkey);
    }
    const queue = [...authors].slice(0, 60);
    let stop = false;
    const next = async () => {
      for (let pk = queue.shift(); pk && !stop; pk = queue.shift()) {
        const key = pk;
        await client.prefetchQuery({ queryKey: ["profile", key], queryFn: () => getProfile(key), staleTime: 60_000 });
      }
    };
    for (let i = 0; i < 4; i++) void next();
    return () => {
      stop = true;
    };
  }, [hiding, posts, client]);
}
