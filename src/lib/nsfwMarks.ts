import { useSyncExternalStore } from "react";
import { useHiddenList } from "@/hooks/useHiddenList";
import { useAuth } from "@/store/auth";
import { useToast } from "@/components/Toast";
import { useAdultMode } from "./contentPrefs";
import { moderationEnabled, sendReport, type ReportTarget } from "./moderation";

/**
 * Other people's posts you marked NSFW: covered on this device, and (RouGee and
 * Nostr posts) sent to RouGee's moderators, who can cover them for everyone.
 * Keys: RouGee post id, Nostr event id, or Bluesky post at-uri.
 */
const KEY = "rougee:nsfw-marks";
const MAX = 500;
const listeners = new Set<() => void>();
let marks: Set<string> | null = null;
let version = 0;

function all(): Set<string> {
  if (marks) return marks;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "[]");
    marks = new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    marks = new Set();
  }
  return marks;
}

function setMark(id: string, on: boolean): void {
  const next = new Set(all());
  next.delete(id);
  if (on) next.add(id);
  marks = new Set([...next].slice(-MAX));
  try {
    localStorage.setItem(KEY, JSON.stringify([...marks]));
  } catch {
    /* storage full: lasts until the app closes */
  }
  version++;
  listeners.forEach((l) => l());
}

export const isMarkedNsfw = (id: string): boolean => all().has(id);
export const marksVersion = (): number => version;
export const subscribeMarks = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useNsfwMark(id: string) {
  const mine = useSyncExternalStore(subscribeMarks, () => all().has(id));
  const byModerator = useHiddenList().mature.has(id);
  const mode = useAdultMode();
  const { publicKey } = useAuth();
  const { toast } = useToast();
  return {
    /** Marked by you. */
    mine,
    /** Marked by you or a moderator. */
    marked: mine || byModerator,
    /** Mark or unmark; `report` = where moderators can find it. */
    toggle: async (report?: ReportTarget) => {
      setMark(id, !mine);
      if (mine) return toast("No longer marked NSFW", "success");
      const done = mode === "hide" ? "Hidden for you" : mode === "blur" ? "Covered for you" : "Marked NSFW. You have blurring turned off in Settings";
      if (!report || !moderationEnabled()) return toast(done, "success");
      try {
        await sendReport(report, "nudity", "Marked NSFW", publicKey || undefined);
        toast(`${done}. Sent to RouGee's moderators to check for everyone.`, "success");
      } catch {
        toast(`${done}. Couldn't reach the moderators, so it's only for you.`, "success");
      }
    },
  };
}
