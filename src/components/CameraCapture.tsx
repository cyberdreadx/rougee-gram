import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImagePlus, Loader2, RefreshCw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { hasNativeGallery, listMedia } from "@/lib/gallery";

/**
 * Full-screen camera, Instagram story style: live preview, shutter, flip, and
 * a small round thumbnail of your newest photo that opens the gallery.
 * Uses getUserMedia, which the native shells allow once the OS camera
 * permission is granted. Nothing is recorded until the shutter is pressed.
 */
export default function CameraCapture({
  onCapture,
  onGallery,
  onClose,
}: {
  onCapture: (file: File) => void;
  onGallery: () => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<string>("");
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    if (!hasNativeGallery) return;
    listMedia({ kind: "photos", quantity: 1 })
      .then((l) => setLatest(l[0]?.thumb ?? ""))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let live = true;
    setReady(false);
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera isn't available here.");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1920 } },
        audio: false,
      })
      .then((s) => {
        if (!live) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = s;
        const v = video.current;
        if (v) {
          v.srcObject = s;
          v.play().catch(() => {});
        }
      })
      .catch((e: unknown) => {
        if (!live) return;
        const name = e instanceof DOMException ? e.name : "";
        setError(
          name === "NotAllowedError"
            ? "Camera access is off. Turn it on in Settings › RouGee › Camera."
            : "Couldn't start the camera.",
        );
      });
    return () => {
      live = false;
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    };
  }, [facing]);

  function shoot() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    if (facing === "user") {
      // Match the mirrored preview, like every phone camera does.
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(v, 0, 0, c.width, c.height);
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    c.toBlob(
      (blob) => {
        if (blob) onCapture(new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.92,
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[200] flex flex-col bg-black text-white" data-testid="camera">
      <video
        ref={video}
        playsInline
        muted
        autoPlay
        onLoadedData={() => setReady(true)}
        className={cn(
          "absolute inset-0 h-full w-full object-cover",
          facing === "user" && "-scale-x-100",
        )}
      />
      {flash && <div className="pointer-events-none absolute inset-0 bg-white/70" />}

      <div className="relative flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),12px)]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close camera"
          className="rounded-full bg-black/40 p-2 backdrop-blur"
        >
          <X className="h-6 w-6" />
        </button>
      </div>

      {(error || !ready) && (
        <div className="relative flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
          {error ? (
            <>
              <p className="text-sm text-white/80">{error}</p>
              <button type="button" onClick={onGallery} className="btn-primary px-5 py-2">
                Choose from library
              </button>
            </>
          ) : (
            <Loader2 className="h-7 w-7 animate-spin text-white/70" />
          )}
        </div>
      )}

      <div className="relative mt-auto flex items-center justify-between px-8 pb-[max(env(safe-area-inset-bottom),20px)] pt-4">
        <button
          type="button"
          onClick={onGallery}
          aria-label="Open gallery"
          className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-full border-2 border-white bg-black/40"
        >
          {latest ? (
            <img src={latest} alt="" className="h-full w-full object-cover" />
          ) : (
            <ImagePlus className="h-5 w-5" />
          )}
        </button>
        <button
          type="button"
          onClick={shoot}
          disabled={!ready}
          aria-label="Take photo"
          className="h-[76px] w-[76px] rounded-full border-[5px] border-white bg-white/20 transition active:scale-95 disabled:opacity-40"
        />
        <button
          type="button"
          onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
          aria-label="Flip camera"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-black/40"
        >
          <RefreshCw className="h-5 w-5" />
        </button>
      </div>
    </div>,
    document.body,
  );
}
