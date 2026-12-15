/**
 * Records the filter camera: the live (filtered) canvas plus the microphone,
 * through MediaRecorder. iOS WebKit records MP4 (H.264/AAC); Chromium/Firefox
 * fall back to WebM.
 */

const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

export function pickRecorderMime(): string {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") return "";
  if (typeof HTMLCanvasElement === "undefined" || !("captureStream" in HTMLCanvasElement.prototype)) return "";
  for (const m of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      /* ignore */
    }
  }
  return "";
}

export interface Recording {
  /** Stops and resolves with the clip (null if nothing was recorded). */
  stop(): Promise<File | null>;
  /** Stops and throws the clip away. */
  cancel(): void;
}

export async function startRecording(opts: {
  /** The filtered preview canvas; null to record the plain camera. */
  canvas: HTMLCanvasElement | null;
  camera: MediaStream | null;
  /** Mirror the plain-camera fallback (selfies). */
  mirror: boolean;
  fallbackVideo: HTMLVideoElement | null;
  fps?: number;
}): Promise<Recording> {
  const mime = pickRecorderMime();
  if (!mime) throw new Error("recording unsupported");
  const fps = opts.fps ?? 30;

  // Video track: the GL canvas already shows the filter and the selfie mirror.
  // Without GL, paint the camera into a 2D canvas so selfies come out as previewed.
  let raf = 0;
  let source = opts.canvas;
  if (!source) {
    const v = opts.fallbackVideo;
    if (!v || !v.videoWidth) throw new Error("camera not ready");
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    const paint = () => {
      ctx.save();
      if (opts.mirror) {
        ctx.translate(c.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(v, 0, 0, c.width, c.height);
      ctx.restore();
      raf = requestAnimationFrame(paint);
    };
    paint();
    source = c;
  }
  const out = source.captureStream(fps);

  // Sound: ask for the mic only when recording starts. No mic → silent clip.
  let mic: MediaStream | null = null;
  try {
    mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    mic.getAudioTracks().forEach((tr) => out.addTrack(tr));
  } catch {
    mic = null;
  }

  const chunks: Blob[] = [];
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(out, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
  } catch {
    rec = new MediaRecorder(out);
  }
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise<void>((res) => {
    rec.onstop = () => res();
  });
  rec.start(1000);

  const cleanup = () => {
    cancelAnimationFrame(raf);
    mic?.getTracks().forEach((tr) => tr.stop());
    out.getVideoTracks().forEach((tr) => tr.stop());
  };

  return {
    async stop() {
      if (rec.state !== "inactive") {
        try {
          rec.requestData();
        } catch {
          /* ignore */
        }
        rec.stop();
      }
      await stopped;
      cleanup();
      if (!chunks.length) return null;
      const type = (rec.mimeType || mime).split(";")[0];
      const ext = type.includes("mp4") ? "mp4" : "webm";
      return new File(chunks, `camera-${Date.now()}.${ext}`, { type });
    },
    cancel() {
      try {
        if (rec.state !== "inactive") rec.stop();
      } catch {
        /* ignore */
      }
      cleanup();
    },
  };
}
