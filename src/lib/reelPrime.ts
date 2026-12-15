/**
 * Make the next reel start instantly.
 *
 * Desktop browsers buffer a paused <video preload="auto">, but iOS loads
 * almost nothing until a video is actually played, so every swipe began
 * with a network round-trip. Priming plays the upcoming reel muted for a
 * moment and pauses it again: that makes the browser fetch the stream, set
 * up its decoder and show the first frame, so the swipe lands on a video
 * that is ready to go.
 */
const primed = new WeakSet<HTMLVideoElement>();

/**
 * Prime `v` unless it is already buffered. `inView` says whether the reel
 * has since become the one on screen (then it is left playing).
 * Returns false when the video has no source yet, so the caller can retry.
 */
export function primeVideo(v: HTMLVideoElement, inView: () => boolean): boolean {
  if (primed.has(v)) return true;
  if (!v.currentSrc && !v.src && !v.srcObject) return false;
  primed.add(v);
  // Already playing, or the browser buffered it by itself: nothing to do.
  if (!v.paused || v.readyState >= 4) return true;

  const wasMuted = v.muted;
  const at = v.currentTime;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    v.removeEventListener("timeupdate", onProgress);
    v.removeEventListener("playing", onProgress);
    window.clearTimeout(timer);
    if (!inView()) {
      v.pause();
      try {
        if (Math.abs(v.currentTime - at) > 0.01) v.currentTime = at;
      } catch {
        /* not seekable yet */
      }
    }
    v.muted = wasMuted;
  };
  const onProgress = () => {
    if (v.readyState >= 3) finish();
  };
  // Never leave a hidden video running if it stalls.
  const timer = window.setTimeout(finish, 5000);
  v.addEventListener("timeupdate", onProgress);
  v.addEventListener("playing", onProgress);
  v.muted = true;
  v.play().catch(finish);
  return true;
}
