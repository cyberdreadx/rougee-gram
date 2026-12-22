/**
 * Posts being uploaded in the background: the composer hands its work over and
 * closes, and UploadBar shows how it's going on every screen. One at a time, in
 * order. Lives in memory only, so quitting the app drops what hasn't posted.
 */
import { useSyncExternalStore } from "react";

export interface PostJob {
  id: number;
  state: "waiting" | "running" | "failed" | "done";
  /** What's happening ("Uploading…"), the error, or the success message. */
  text: string;
  /** 0…1 over the whole job. */
  progress: number;
  /** Too late to cancel: the post is being written. */
  committed: boolean;
  thumb?: string;
  /** The new post, for "View". */
  postId?: string;
}

/** What the running work uses to report back. */
export interface JobHandle {
  stage: (text: string) => void;
  progress: (fraction: number) => void;
  /** Call right before publishing. Until then the job can be cancelled and restarted safely. */
  commit: () => void;
  done: (message: string, postId?: string) => void;
}

/** Thrown into the work when its job was cancelled. */
export class PostCancelled extends Error {}

interface Work {
  run: (job: JobHandle) => Promise<void>;
  thumbBlob?: string;
  autoRetries: number;
}

let jobs: PostJob[] = [];
const work = new Map<number, Work>();
const listeners = new Set<() => void>();
let nextId = 1;
let running = false;

function set(next: PostJob[]) {
  jobs = next;
  listeners.forEach((l) => l());
}
const patch = (id: number, p: Partial<PostJob>) => set(jobs.map((j) => (j.id === id ? { ...j, ...p } : j)));
const find = (id: number) => jobs.find((j) => j.id === id);

export function usePostJobs(): PostJob[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => jobs,
  );
}

/** Whether a post would be lost if the page went away now. */
export const hasUnsentPosts = () => jobs.some((j) => j.state !== "done");

/** Resolves once nothing is uploading (failed posts don't hold it up). */
export function whenPostsIdle(): Promise<void> {
  const idle = () => !jobs.some((j) => j.state === "waiting" || j.state === "running");
  if (idle()) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (!idle()) return;
      listeners.delete(check);
      resolve();
    };
    listeners.add(check);
  });
}

export function enqueuePost(opts: {
  text: string;
  /** A picture for the bar: a blob, or a URL. */
  thumb?: Blob | string;
  run: (job: JobHandle) => Promise<void>;
}): void {
  const id = nextId++;
  const thumbBlob = opts.thumb instanceof Blob ? URL.createObjectURL(opts.thumb) : undefined;
  work.set(id, { run: opts.run, thumbBlob, autoRetries: 0 });
  set([
    ...jobs,
    {
      id,
      state: "waiting",
      text: opts.text,
      progress: 0,
      committed: false,
      thumb: thumbBlob ?? (typeof opts.thumb === "string" ? opts.thumb : undefined),
    },
  ]);
  void pump();
}

export function retryPost(id: number): void {
  if (find(id)?.state !== "failed") return;
  patch(id, { state: "waiting", progress: 0, committed: false, text: "" });
  void pump();
}

/** Cancel an upload, or clear a finished or failed one from the bar. */
export function removePost(id: number): void {
  const url = work.get(id)?.thumbBlob;
  if (url) URL.revokeObjectURL(url);
  work.delete(id);
  set(jobs.filter((j) => j.id !== id));
}

async function pump(): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (let next; (next = jobs.find((j) => j.state === "waiting")); ) await runJob(next.id);
  } finally {
    running = false;
  }
}

async function runJob(id: number): Promise<void> {
  const w = work.get(id)!;
  const alive = () => {
    if (!find(id)) throw new PostCancelled();
  };
  // Phones pause uploads while another app is in front; those failures aren't
  // the user's to deal with.
  let wasHidden = document.hidden;
  const onHide = () => (wasHidden ||= document.hidden);
  document.addEventListener("visibilitychange", onHide);
  patch(id, { state: "running" });
  try {
    await w.run({
      stage: (text) => (alive(), patch(id, { text })),
      progress: (f) => {
        alive();
        // Never backwards, and in steps the eye can see.
        if (f >= (find(id)?.progress ?? 0) + 0.005) patch(id, { progress: Math.min(1, f) });
      },
      commit: () => (alive(), patch(id, { committed: true, progress: 0.95 })),
      done: (text, postId) => patch(id, { state: "done", progress: 1, text, postId }),
    });
    if (find(id)?.state === "running") patch(id, { state: "done", progress: 1 });
    setTimeout(() => find(id)?.state === "done" && removePost(id), 5000);
  } catch (e) {
    const job = find(id);
    if (!job) return; // cancelled
    if (wasHidden && !job.committed && w.autoRetries < 3) {
      w.autoRetries++;
      await visible();
      if (find(id)) patch(id, { state: "waiting", progress: 0 });
      return;
    }
    console.warn("[post] failed", e);
    patch(id, { state: "failed", text: e instanceof Error ? e.message : "" });
  } finally {
    document.removeEventListener("visibilitychange", onHide);
  }
}

/** Once the app is in front again, plus a moment for the connection to return. */
async function visible(): Promise<void> {
  if (document.hidden) {
    await new Promise<void>((resolve) => {
      const check = () => {
        if (document.hidden) return;
        document.removeEventListener("visibilitychange", check);
        resolve();
      };
      document.addEventListener("visibilitychange", check);
    });
  }
  await new Promise((r) => setTimeout(r, 1000));
}

// On the website: ask before closing the tab on an unsent post.
window.addEventListener("beforeunload", (e) => {
  if (hasUnsentPosts()) e.preventDefault();
});
