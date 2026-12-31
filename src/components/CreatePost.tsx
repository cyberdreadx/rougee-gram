import { useCallback, useEffect, useRef, useState } from "react";
import { enqueuePost, type JobHandle } from "@/lib/postQueue";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ImagePlus,
  Loader2,
  X,
  Crop,
  Film,
  Scissors,
  AlertTriangle,
  ChevronDown,
  Music2,
  Wand2,
  Plus,
  Trash2,
  Rocket,
  Sparkles,
  Lock,
  Camera,
} from "lucide-react";
import { useAuth } from "@/store/auth";
import { useMyProfile } from "@/hooks/useProfile";
import { shareToNostr, getMirrorPref, setMirrorPref } from "@/lib/nostrMirror";
import { mirrorPostToBluesky, getBskyMirrorPref, setBskyMirrorPref } from "@/lib/bskyMirror";
import { useBskySession } from "@/lib/bsky";
import { recordMentions, extractMentions } from "@/lib/mentions";
import MentionCaption from "./MentionCaption";
import { LinkCardDraft } from "./LinkCard";
import { usePrefetchMentionCandidates } from "@/hooks/useMentionAutocomplete";
import TagPeople from "./TagPeople";
import TagStickers, { defaultTagPos } from "./TagStickers";
import StoryStudio, { type StoryEdits } from "./StoryStudio";
import Avatar from "./Avatar";
import { useToast } from "./Toast";
import Modal from "./Modal";
import { processImage, readImageSize } from "@/lib/image";
import GifPicker from "./GifPicker";
import {
  processVideo,
  isVideoFile,
  VIDEO_WARN_BYTES,
  STREAM_WORKER_MAX_BYTES,
  REEL_MAX_SECONDS,
  formatBytes,
  type ProcessedVideo,
} from "@/lib/video";
import { putImage, activeBackend, streamEnabled, putStream, putStreamDirect } from "@/lib/media";
import { putGated, subsEnabled } from "@/lib/subs";
import {
  encodePhoto,
  encodeVideo,
  encodeStory,
  encodeCarousel,
  decodeBody,
  CAPTION_LIMIT,
  CAROUSEL_MAX,
  POST_BODY_LIMIT,
  CTA_ACTIONS,
  type AdCta,
} from "@/lib/envelope";
import { recordSoundUse } from "@/lib/sounds";
import { muxReel, muxEnabled } from "@/lib/mux";
import { requestFaucet } from "@/lib/rouge";
import { invalidateFeeds } from "@/hooks/useSocial";
import type { Sound } from "@/hooks/useSounds";
import * as write from "@/lib/write";
import SoundPicker from "./SoundPicker";
import ReelMusicPreview from "./ReelMusicPreview";
import PhotoMusicPicker from "./PhotoMusicPicker";
import TextCardPicker, { NO_CARD, cardActive, type CardState } from "./TextCardPicker";
import { renderCardBlob, CARD_MAX_CHARS } from "@/lib/textCard";
import PhotoEditor from "./PhotoEditor";
import type { PhotoEdit } from "./PhotoEditorBasic";
import LocationAutocomplete from "./LocationAutocomplete";
import { promoteEnabled } from "@/lib/promote";
import { cn } from "@/lib/utils";
import { isNative } from "@/lib/native";
import { hasNativeGallery } from "@/lib/gallery";
import GalleryPicker from "./GalleryPicker";
import CameraCapture from "./CameraCapture";

export type CreateMode = "post" | "text" | "story" | "reel";

/** Max posts in a single thread (matches X's cap). */
const THREAD_MAX = 25;

export default function CreatePostDialog({
  initialMode,
  initialSound,
  onClose,
  onAdCreated,
}: {
  initialMode: CreateMode;
  initialSound?: Sound | null;
  onClose: () => void;
  onAdCreated: (postId: string) => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<CreateMode>(initialMode);
  const isStory = mode === "story";
  const isReelMode = mode === "reel";
  const isTextMode = mode === "text";
  const { wallet, publicKey, isExtensionWallet, address } = useAuth();
  const myProfile = useMyProfile();
  const [mirror, setMirror] = useState(getMirrorPref());
  const [mirrorBsky, setMirrorBsky] = useState(getBskyMirrorPref());
  const bskySession = useBskySession(address || "anon");
  const { toast } = useToast();
  const client = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  // Stories open straight into the camera in the app, like Instagram.
  const [cameraOpen, setCameraOpen] = useState(isNative && (initialMode === "story" || initialMode === "reel"));

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [moreImages, setMoreImages] = useState<File[]>([]);
  const [moreUrls, setMoreUrls] = useState<string[]>([]);
  const [square, setSquare] = useState(false);
  const [isReel, setIsReel] = useState(false);
  // GIF-as-post state. Two sources, both posted as an animated photo envelope:
  //  • gifPick    — a GIPHY URL chosen from the picker (no upload; GIPHY hosts it)
  //  • a .gif file — kept in `file` with `isGifFile` set, uploaded raw (NOT run
  //    through processImage, which canvas-re-encodes and would flatten animation)
  const [isGifFile, setIsGifFile] = useState(false);
  const [gifDims, setGifDims] = useState<{ w: number; h: number } | null>(null);
  const [gifPick, setGifPick] = useState<{ url: string; w?: number; h?: number } | null>(null);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [crop916, setCrop916] = useState(false);
  const [vinfo, setVinfo] = useState<ProcessedVideo | null>(null);
  const [processing, setProcessing] = useState(false);
  const [caption, setCaption] = useState("");
  const [storyTags, setStoryTagsRaw] = useState<string[]>([]);
  // Flat [x, y, …] sticker positions (% of the image), parallel to storyTags.
  const [storyTagPos, setStoryTagPos] = useState<number[]>([]);
  const setStoryTags = (next: string[]) => {
    // Keep each remaining tag's position when tags are added/removed.
    setStoryTagPos((prev) =>
      next.flatMap((h, i) => {
        const old = storyTags.indexOf(h);
        return old >= 0 && Number.isFinite(prev[old * 2])
          ? [prev[old * 2], prev[old * 2 + 1]]
          : defaultTagPos(i);
      }),
    );
    setStoryTagsRaw(next);
  };
  usePrefetchMentionCandidates(); // warm @mention suggestions from who you follow
  const [hideLikes, setHideLikes] = useState(false);
  const [hideExplore, setHideExplore] = useState(false);
  const [mature, setMature] = useState(false);
  const [noComments, setNoComments] = useState(false);
  const [noMediaComments, setNoMediaComments] = useState(false);
  const [location, setLocation] = useState("");
  const [isAd, setIsAd] = useState(false);
  const [gated, setGated] = useState(false);
  const [ctaAction, setCtaAction] = useState("learn_more");
  const [ctaUrl, setCtaUrl] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sound, setSound] = useState<Sound | null>(initialSound ?? null);
  const [soundStart, setSoundStart] = useState(initialSound?.previewStart ?? 0);
  const [showSounds, setShowSounds] = useState(false);
  const [editing, setEditing] = useState(false);
  // The untouched photo behind an edited one, so its text and filters stay editable.
  const [edited, setEdited] = useState<{ original: string; result: string; edit: PhotoEdit } | null>(null);
  useEffect(() => {
    if (!edited || edited.result === previewUrl) return;
    URL.revokeObjectURL(edited.original); // another photo was picked
    setEdited(null);
  }, [edited, previewUrl]);
  const [busy, setBusy] = useState(false);
  // Text/filter/effect edits from the full-screen story editor.
  const storyEditsRef = useRef<StoryEdits | null>(null);
  const [stage, setStageText] = useState("");
  // The post once it's handed to the background queue. The share functions below
  // keep running after this dialog is gone, on the values from that moment.
  const job = useRef<JobHandle | null>(null);
  const setStage = (text: string) => (job.current ? job.current.stage(text) : setStageText(text));
  /** Upload a file; it moves the progress bar from `from` to `to`. */
  const upload = (blob: Blob, name: string, from = 0.05, to = 0.9) =>
    putImage(blob, name, (f) => job.current?.progress(from + (to - from) * f));
  // Parts of a thread already posted, so "Try again" goes on from there.
  const thread = useRef<{ next: number; rootId?: string }>({ next: 0 });
  // Text/thread composer: one string per thread segment (X-style). First entry
  // is the top-level post; the rest are chained self-replies.
  const [segments, setSegments] = useState<string[]>([""]);
  // Text card: a themed background / meme photo for a single text post.
  const [card, setCard] = useState<CardState>(NO_CARD);

  const audioEnv = sound
    ? {
        id: sound.id,
        url: sound.audioUrl,
        title: sound.title,
        artist: sound.artist,
        start: soundStart || undefined,
      }
    : undefined;

  function buildAdCta(): AdCta | undefined {
    const url = ctaUrl.trim();
    if (!isAd || !url) return undefined;
    return { action: ctaAction, url: /^https?:\/\//i.test(url) ? url : `https://${url}` };
  }

  const backend = activeBackend();
  // Posting an animated GIF: a GIPHY pick (no file) or an uploaded .gif file.
  const gifMode = !!gifPick || isGifFile;
  const kind = file
    ? isVideoFile(file)
      ? "video"
      : moreImages.length > 0
        ? "carousel"
        : "image"
    : null;
  const carouselUrls = [previewUrl, ...moreUrls];
  const reelAllowed =
    !vinfo?.duration || vinfo.duration <= REEL_MAX_SECONDS;
  // Music: reels/videos, and photo or carousel posts (not stories or GIFs).
  const musicAllowed =
    !isStory && (kind === "video" || ((kind === "image" || kind === "carousel") && !gifMode));

  const pickFiles = useCallback(
    async (list: FileList | File[] | null) => {
      const files = list ? Array.from(list) : [];
      if (!files.length) return;
      const first = files[0];
      const isImg = first.type.startsWith("image/");
      const isVid = first.type.startsWith("video/");
      if (!isImg && !isVid) {
        toast(t("create.chooseFile"), "error");
        return;
      }
      if (isReelMode && !isVid) {
        toast(t("create.reelsAreVideos"), "error");
        return;
      }
      setVinfo(null);
      setSquare(false);
      setIsReel(false);
      setIsGifFile(false);
      setGifDims(null);
      setGifPick(null);

      // Animated GIFs post as a photo, but keep their animation: store the raw
      // file (uploaded as-is later) instead of carousel/processed-image paths.
      // Stories/reels don't support animated GIFs, so only in regular post mode.
      if (isImg && first.type === "image/gif" && !isStory && !isReelMode) {
        setFile(first);
        setIsGifFile(true);
        setMoreImages([]);
        setMoreUrls((prev) => {
          prev.forEach((u) => URL.revokeObjectURL(u));
          return [];
        });
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(first);
        });
        readImageSize(first).then(setGifDims).catch(() => setGifDims(null));
        return;
      }

      if (isVid) {
        setFile(first);
        setMoreImages([]);
        setMoreUrls((prev) => {
          prev.forEach((u) => URL.revokeObjectURL(u));
          return [];
        });
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(first);
        });
        setProcessing(true);
        try {
          const info = await processVideo(first);
          setVinfo(info);
          const allowed = !info.duration || info.duration <= REEL_MAX_SECONDS;
          // Reel mode always posts as a reel; otherwise auto-detect vertical clips.
          setIsReel(allowed && (isReelMode || info.isPortrait));
          setTrimStart(0);
          setTrimEnd(info.duration || 0);
          // Frame non-vertical footage to 9:16 automatically in reel mode.
          setCrop916(isReelMode && !info.isPortrait);
        } catch (e) {
          toast(e instanceof Error ? e.message : t("create.couldNotReadVideo"), "error");
          setFile(null);
          setPreviewUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return "";
          });
        } finally {
          setProcessing(false);
        }
        return;
      }

      // Images — up to CAROUSEL_MAX (stories are single).
      const imgs = files
        .filter((f) => f.type.startsWith("image/"))
        .slice(0, isStory ? 1 : CAROUSEL_MAX);
      const [primary, ...rest] = imgs;
      setFile(primary);
      setMoreImages(rest);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(primary);
      });
      setMoreUrls((prev) => {
        prev.forEach((u) => URL.revokeObjectURL(u));
        return rest.map((f) => URL.createObjectURL(f));
      });
    },
    [toast, isStory, isReelMode],
  );

  function reset() {
    if (card.photoUrl) URL.revokeObjectURL(card.photoUrl);
    setCard(NO_CARD);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    moreUrls.forEach((u) => URL.revokeObjectURL(u));
    setFile(null);
    setPreviewUrl("");
    setMoreImages([]);
    setMoreUrls([]);
    setCaption("");
    setStoryTags([]);
    setHideLikes(false);
    setHideExplore(false);
    setMature(false);
    setNoComments(false);
    setIsAd(false);
    setGated(false);
    setCtaAction("learn_more");
    setCtaUrl("");
    setNoMediaComments(false);
    setLocation("");
    setShowAdvanced(false);
    setSound(null);
    setSoundStart(0);
    setShowSounds(false);
    setSquare(false);
    setIsReel(false);
    setIsGifFile(false);
    setGifDims(null);
    setGifPick(null);
    setTrimStart(0);
    setTrimEnd(0);
    setCrop916(false);
    setVinfo(null);
    setSegments([""]);
  }

  function handleEdited(blob: Blob, edit: PhotoEdit) {
    const result = URL.createObjectURL(blob);
    setFile(new File([blob], "edited.webp", { type: "image/webp" }));
    if (edited) URL.revokeObjectURL(edited.result);
    setEdited({ original: edited?.original ?? previewUrl, result, edit });
    setPreviewUrl(result);
    setEditing(false);
  }

  function switchMode(m: CreateMode) {
    if (m === mode) return;
    reset();
    setMode(m);
    setCameraOpen(isNative && (m === "story" || m === "reel"));
  }

  function uploadStage() {
    return backend === "local" ? t("create.savingLocally") : t("create.uploadingGeneric");
  }

  async function shareImage() {
    if (!file || !wallet) return;
    setStage(t("create.processingImage"));
    const img = await processImage(file, { square, maxSize: 1440, quality: 0.82 });
    setStage(uploadStage());
    // Subscribers-only: upload to the gated store (served only to subscribers).
    const gate = gated && !isAd && !!publicKey;
    const cid = gate ? await putGated(img.blob, publicKey) : (await upload(img.blob, "photo")).ref;
    setStage(t("create.signingPosting"));
    const body = encodePhoto({
      cid,
      mime: img.mime,
      w: img.width,
      h: img.height,
      cap: caption.trim() || undefined,
      hl: hideLikes || undefined,
      nx: hideExplore || undefined,
      m18: mature || undefined,
      nc: noComments || undefined,
      nmc: noMediaComments || undefined,
      loc: location.trim() || undefined,
      tags: isAd ? undefined : storyTagList(),
      ad: isAd || undefined,
      cta: buildAdCta(),
      g: gate || undefined,
      audio: audioEnv,
    });
    await submit(body);
  }

  /** Post an animated GIF (from the GIPHY picker or an uploaded .gif file) as a
   *  photo-type post. GIPHY GIFs keep their remote URL as the cid; uploaded GIFs
   *  are stored raw (no re-encode) so the animation survives. */
  async function shareGif() {
    if (!wallet) return;
    let cid: string;
    let w: number | undefined;
    let h: number | undefined;
    if (gifPick) {
      cid = gifPick.url;
      w = gifPick.w;
      h = gifPick.h;
    } else if (file) {
      setStage(uploadStage());
      const media = await upload(file, "gif");
      cid = media.ref;
      w = gifDims?.w;
      h = gifDims?.h;
    } else {
      return;
    }
    setStage(t("create.signingPosting"));
    await submit(
      encodePhoto({
        cid,
        mime: "image/gif",
        w,
        h,
        cap: caption.trim() || undefined,
        hl: hideLikes || undefined,
        nx: hideExplore || undefined,
        m18: mature || undefined,
        nc: noComments || undefined,
        nmc: noMediaComments || undefined,
        loc: location.trim() || undefined,
        tags: isAd ? undefined : storyTagList(),
        ad: isAd || undefined,
        cta: buildAdCta(),
      }),
    );
  }

  async function shareVideo() {
    if (!vinfo || !wallet) return;

    // Muxed path — bake the attached track into the file for perfect, single-file
    // A/V sync. Runs synchronously (signed posts can't be edited afterward to
    // swap the file). On any failure it falls through to the two-element paths.
    if (audioEnv && muxEnabled()) {
      setStage(t("create.mixingAudio"));
      const muxed = await muxReel({
        video: vinfo.blob,
        audioUrl: audioEnv.url,
        start: soundStart,
        trimStart: trimStart > 0.05 ? trimStart : undefined,
        trimEnd: vinfo.duration && trimEnd < vinfo.duration - 0.05 ? trimEnd : undefined,
      });
      if (muxed) {
        let posterRef: string | undefined;
        if (vinfo.poster) {
          setStage(t("create.uploadingThumbnail"));
          posterRef = (await upload(vinfo.poster, "poster", 0, 0.05)).ref;
        }
        const dur = trimEnd > trimStart ? trimEnd - trimStart : vinfo.duration || 0;
        setStage(t("create.signingPosting"));
        await submit(
          encodeVideo({
            t: isReel && reelAllowed ? "reel" : "video",
            cid: muxed.ref,
            mime: muxed.mime,
            w: vinfo.width || undefined,
            h: vinfo.height || undefined,
            dur: dur ? Math.round(dur) : undefined,
            poster: posterRef,
            // trim is baked into the file — no start/end playback window.
            crop: crop916 ? "9:16" : undefined,
            cap: caption.trim() || undefined,
            hl: hideLikes || undefined,
            nx: hideExplore || undefined,
            m18: mature || undefined,
            nc: noComments || undefined,
            nmc: noMediaComments || undefined,
            loc: location.trim() || undefined,
            tags: isAd ? undefined : storyTagList(),
            ad: isAd || undefined,
            cta: buildAdCta(),
            audio: audioEnv, // kept for attribution (♪ chip + sound page)
            mx: 1,
          }),
        );
        return;
      }
      // mux unavailable / failed — continue with the normal paths below.
    }

    // Cloudflare Stream path — adaptive HLS + auto thumbnail. Large clips upload
    // straight to Stream (dodging the ~100MB Worker limit) with a progress %.
    if (streamEnabled()) {
      setStage(t("create.uploadingVideo"));
      const s =
        vinfo.blob.size > STREAM_WORKER_MAX_BYTES
          ? await putStreamDirect(vinfo.blob, {
              onProgress: (f) => {
                setStage(`${t("create.uploadingVideo")} ${Math.round(f * 100)}%`);
                job.current?.progress(0.8 * f);
              },
            })
          : await putStream(vinfo.blob, (f) => job.current?.progress(0.8 * f));
      let poster = s.thumbnail;
      if (!poster && vinfo.poster) {
        setStage(t("create.uploadingThumbnail"));
        poster = (await upload(vinfo.poster, "poster", 0, 0.05)).ref;
      }
      setStage(t("create.signingPosting"));
      await submit(
        encodeVideo({
          t: isReel && reelAllowed ? "reel" : "video",
          cid: s.hls,
          mime: "application/x-mpegURL",
          w: vinfo.width || undefined,
          h: vinfo.height || undefined,
          dur: vinfo.duration ? Math.round(vinfo.duration) : undefined,
          poster,
          start: trimStart > 0.05 ? Math.round(trimStart * 10) / 10 : undefined,
          end:
            vinfo.duration && trimEnd < vinfo.duration - 0.05
              ? Math.round(trimEnd * 10) / 10
              : undefined,
          crop: crop916 ? "9:16" : undefined,
          cap: caption.trim() || undefined,
          hl: hideLikes || undefined,
          nx: hideExplore || undefined,
          m18: mature || undefined,
          nc: noComments || undefined,
          nmc: noMediaComments || undefined,
          loc: location.trim() || undefined,
          tags: isAd ? undefined : storyTagList(),
          ad: isAd || undefined,
          cta: buildAdCta(),
          audio: audioEnv,
        }),
      );
      return;
    }

    // R2 path (Stream off): the Worker proxies the bytes, so the ~100MB cap
    // applies here. Big videos need Cloudflare Stream (direct upload).
    if (vinfo.blob.size > STREAM_WORKER_MAX_BYTES) {
      throw new Error(
        `This video is ${formatBytes(vinfo.blob.size)} — enable Cloudflare Stream for videos over ${formatBytes(STREAM_WORKER_MAX_BYTES)}.`,
      );
    }
    let posterRef: string | undefined;
    if (vinfo.poster) {
      setStage(t("create.uploadingThumbnail"));
      posterRef = (await upload(vinfo.poster, "poster", 0, 0.05)).ref;
    }
    setStage(uploadStage());
    const media = await upload(vinfo.blob, "video");
    setStage(t("create.signingPosting"));
    const body = encodeVideo({
      t: isReel && reelAllowed ? "reel" : "video",
      cid: media.ref,
      mime: vinfo.mime,
      w: vinfo.width || undefined,
      h: vinfo.height || undefined,
      dur: vinfo.duration ? Math.round(vinfo.duration) : undefined,
      poster: posterRef,
      start: trimStart > 0.05 ? Math.round(trimStart * 10) / 10 : undefined,
      end:
        vinfo.duration && trimEnd < vinfo.duration - 0.05
          ? Math.round(trimEnd * 10) / 10
          : undefined,
      crop: crop916 ? "9:16" : undefined,
      cap: caption.trim() || undefined,
      hl: hideLikes || undefined,
      nx: hideExplore || undefined,
      m18: mature || undefined,
      nc: noComments || undefined,
      nmc: noMediaComments || undefined,
      loc: location.trim() || undefined,
      tags: isAd ? undefined : storyTagList(),
      ad: isAd || undefined,
      cta: buildAdCta(),
      audio: audioEnv,
    });
    await submit(body);
  }

  async function shareStory() {
    if (!wallet || !file) return;
    if (kind === "video") {
      if (!vinfo) return;
      let posterRef: string | undefined;
      if (vinfo.poster) {
        setStage(t("create.uploadingThumbnail"));
        posterRef = (await upload(vinfo.poster, "poster", 0, 0.05)).ref;
      }
      setStage(uploadStage());
      const media = await upload(vinfo.blob, "story");
      setStage(t("create.signingPosting"));
      await submit(
        encodeStory({
          cid: media.ref,
          mime: vinfo.mime,
          w: vinfo.width || undefined,
          h: vinfo.height || undefined,
          dur: vinfo.duration ? Math.round(vinfo.duration) : undefined,
          poster: posterRef,
          cap: caption.trim() || undefined,
          tags: storyTagList(),
          ...storyEditFields(),
        }),
      );
    } else {
      setStage(t("create.processingImage"));
      const img = await processImage(file, { maxSize: 1440, quality: 0.85 });
      setStage(uploadStage());
      const media = await upload(img.blob, "story");
      setStage(t("create.signingPosting"));
      await submit(
        encodeStory({
          cid: media.ref,
          mime: img.mime,
          w: img.width,
          h: img.height,
          cap: caption.trim() || undefined,
          tags: storyTagList(),
          tagPos: storyTagPosList(),
          ...storyEditFields(),
        }),
      );
    }
  }

  /** Editor overlays; @mentions typed in texts are tagged (and notified). */
  function storyEditFields() {
    const e = storyEditsRef.current;
    const m18 = mature || e?.m18 || undefined;
    if (!e) return { m18 };
    const tags = [...new Set([...storyTags, ...e.mentions])];
    return {
      txts: e.txts.length ? e.txts : undefined,
      stk: e.stk.length ? e.stk : undefined,
      flt: e.flt,
      fx: e.fx,
      audio: e.audio,
      m18,
      ...(tags.length ? { tags: tags.map((h) => `@${h}`) } : {}),
    };
  }

  function storyTagList(): string[] | undefined {
    return storyTags.length ? storyTags.map((h) => `@${h}`) : undefined;
  }

  // Sticker positions only apply to photo stories (video stickers sit in a row).
  function storyTagPosList(): number[] | undefined {
    if (!storyTags.length || kind !== "image") return undefined;
    return storyTags.flatMap((_, i) =>
      Number.isFinite(storyTagPos[i * 2]) ? [storyTagPos[i * 2], storyTagPos[i * 2 + 1]] : defaultTagPos(i),
    );
  }

  async function shareCarousel() {
    if (!file || !wallet) return;
    const all = [file, ...moreImages].slice(0, CAROUSEL_MAX);
    const items: { cid: string; mime: string; w: number; h: number }[] = [];
    for (let i = 0; i < all.length; i++) {
      setStage(t("create.processingN", { current: i + 1, total: all.length }));
      const img = await processImage(all[i], { maxSize: 1440, quality: 0.82 });
      setStage(t("create.uploadingN", { current: i + 1, total: all.length }));
      const media = await upload(img.blob, "photo", (i / all.length) * 0.9, ((i + 1) / all.length) * 0.9);
      items.push({ cid: media.ref, mime: img.mime, w: img.width, h: img.height });
    }
    setStage(t("create.signingPosting"));
    await submit(
      encodeCarousel({
        items,
        cap: caption.trim() || undefined,
        hl: hideLikes || undefined,
        nx: hideExplore || undefined,
        m18: mature || undefined,
        nc: noComments || undefined,
        nmc: noMediaComments || undefined,
        loc: location.trim() || undefined,
        tags: isAd ? undefined : storyTagList(),
        ad: isAd || undefined,
        cta: buildAdCta(),
        audio: audioEnv,
      }),
    );
  }

  /**
   * Post a text post, or a whole thread. The first part is a top-level post; the
   * continuation parts are posted as replies to that root (all pointing at the
   * root, not chained one-to-the-next) so the whole thread comes back from a
   * single `getPostReplies(root)` and renders top-down. Empty parts are dropped.
   */
  /** A text post on a themed background (or a meme on your photo): drawn to
   *  an image and posted as a photo, the words kept as its alt text. */
  async function shareCard(text: string) {
    setStage(t("card.rendering", "Making your card…"));
    const img = await renderCardBlob({
      text,
      themeId: card.themeId ?? "black",
      styleId: card.styleId,
      photo: card.photo,
    });
    setStage(uploadStage());
    const media = await upload(img.blob, "photo");
    setStage(t("create.signingPosting"));
    await submit(
      encodePhoto({
        cid: media.ref,
        mime: img.mime,
        w: img.w,
        h: img.h,
        alt: text.slice(0, CARD_MAX_CHARS),
      }),
    );
  }

  async function shareText() {
    if (!wallet) return;
    const writer = { wallet, publicKey, isExtensionWallet };
    const parts = segments.map((s) => s.trim()).filter(Boolean);
    if (!parts.length) {
      toast(t("create.writeSomething"), "error");
      return;
    }
    if (parts.length === 1 && cardActive(card) && parts[0].length <= CARD_MAX_CHARS) {
      await shareCard(parts[0]);
      return;
    }
    job.current?.commit();
    let rootId = thread.current.rootId;
    for (let i = thread.current.next; i < parts.length; i++) {
      setStage(
        parts.length > 1
          ? t("create.postingN", { current: i + 1, total: parts.length })
          : t("create.signingPosting"),
      );
      const parentId = i === 0 ? undefined : rootId;
      let res = await write.createPost(writer, parts[i], parentId);
      if (!res.success && needsFunds(res.error) && !isExtensionWallet) {
        setStage(t("create.fundingFaucet"));
        await requestFaucet(wallet);
        res = await write.createPost(writer, parts[i], parentId);
      }
      if (!res.success) {
        throw new Error(
          i === 0
            ? res.error || t("create.postFailed")
            : t("create.threadFailed", {
                done: i,
                total: parts.length,
                error: res.error || t("create.unknownError"),
              }),
        );
      }
      if (i === 0) {
        rootId = write.newPostId(res);
        // Without the root's id we can't attach the continuation — stop cleanly.
        if (!rootId && parts.length > 1) {
          throw new Error(t("create.threadLinkFailed"));
        }
      }
      thread.current = { next: i + 1, rootId };
    }
    invalidateFeeds(client, publicKey);
    // Notify any @mentioned users (chain-verified server-side; best-effort).
    if (rootId) recordMentions(rootId, extractMentions(parts.join("\n\n")));
    if (mirror) {
      shareToNostr(
        address || "anon",
        parts.join("\n\n"),
        { name: myProfile?.name },
        rootId,
      ).catch(() => {});
    }
    if (bskySession && mirrorBsky) {
      mirrorPostToBluesky(address || "anon", parts.join("\n\n"), rootId).catch(() => {});
    }
    job.current?.done(parts.length > 1 ? t("create.threadPosted") : t("create.posted"), rootId);
    reset();
  }

  async function submit(body: string) {
    if (!wallet) return;
    const writer = { wallet, publicKey, isExtensionWallet };
    job.current?.commit();
    let res = await write.createPost(writer, body);
    if (!res.success && needsFunds(res.error) && !isExtensionWallet) {
      setStage(t("create.fundingFaucet"));
      await requestFaucet(wallet);
      res = await write.createPost(writer, body);
    }
    if (!res.success) throw new Error(res.error || t("create.postFailed"));
    invalidateFeeds(client, publicKey);

    // Notify any @mentioned users (chain-verified server-side; best-effort).
    // Stories notify both caption @mentions and "Tag people" tags (they're
    // "@handle" strings in the body, so extractMentions finds them too).
    const createdId = !isAd ? write.newPostId(res) : undefined;
    if (createdId) recordMentions(createdId, extractMentions(body));

    // Index a reel's attached track so it shows on the track's sound page +
    // trending (chain-verified server-side; best-effort, no-op while dormant).
    if (createdId) {
      const d = decodeBody(body);
      if (
        (d.kind === "video" || d.kind === "photo" || d.kind === "carousel") &&
        d.data.audio?.id
      )
        recordSoundUse(createdId, d.data.audio.id);
    }

    // Opt-in: broadcast a copy to Nostr (skip ads + ephemeral stories).
    if (!isAd && !isStory && mirror) {
      shareToNostr(
        address || "anon",
        body,
        { name: myProfile?.name },
        createdId,
      ).catch(() => {});
    }
    if (!isAd && !isStory && bskySession && mirrorBsky) {
      mirrorPostToBluesky(address || "anon", body, createdId).catch(() => toast("Couldn't share to Bluesky", "error"));
    }

    // A "dark post" ad is a real post but is hidden from the author's profile
    // and every organic feed — it only surfaces once it's boosted. Jump the
    // author straight into the boost flow so the creative doesn't vanish.
    if (isAd) {
      const newId = write.newPostId(res);
      reset();
      onClose();
      if (newId) {
        toast(t("create.adCreated"), "success");
        onAdCreated(newId);
      } else {
        toast(t("create.adCreatedNoBoost"), "error");
      }
      return;
    }

    job.current?.done(
      isStory
        ? t("create.storyPosted")
        : isReel && kind === "video"
          ? t("create.reelPosted")
          : t("create.posted"),
      isStory ? undefined : createdId,
    );
    reset();
  }

  async function share() {
    if (!wallet || processing) return;
    if (!isTextMode && !file && !gifPick) return;
    const run = async () => {
      if (isTextMode) await shareText();
      else if (gifMode) await shareGif();
      else if (isStory) await shareStory();
      else if (kind === "video") await shareVideo();
      else if (kind === "carousel") await shareCarousel();
      else await shareImage();
    };
    if (!isAd) {
      if (job.current || busy) return; // double tap
      setBusy(true);
      enqueuePost({
        text: t("common.posting"),
        thumb: kind === "video" ? (vinfo?.poster ?? undefined) : (file ?? gifPick?.url),
        run: (handle) => {
          job.current = handle;
          return run();
        },
      });
      onClose();
      return;
    }
    // An ad goes on to its budget right after posting, so that one is waited for.
    setBusy(true);
    try {
      await run();
    } catch (e) {
      toast(e instanceof Error ? e.message : t("create.couldNotPost"), "error");
    } finally {
      setBusy(false);
      setStage("");
    }
  }

  const tooBig = kind === "video" && file ? file.size > VIDEO_WARN_BYTES : false;

  const title = isStory
    ? t("create.newStory")
    : isReelMode
      ? t("create.newReel")
      : isTextMode
        ? segments.length > 1
          ? t("create.newThread")
          : t("create.newPost")
        : t("create.newPost");

  return (
    <Modal onClose={busy ? () => {} : onClose} title={title} maxWidth="max-w-lg">
      {/* Mode tabs — Instagram's POST / STORY / REEL selector. */}
      <div className="segmented mb-4">
        {(["post", "text", "story", "reel"] as CreateMode[]).map((m) => (
          <button
            key={m}
            disabled={busy}
            onClick={() => switchMode(m)}
            className={cn("segment py-2", mode === m && "segment-active")}
          >
            {t(`create.${m}`)}
          </button>
        ))}
      </div>

      {isTextMode ? (
        <ThreadComposer
          segments={segments}
          setSegments={setSegments}
          allowThread={!isExtensionWallet}
          busy={busy}
          stage={stage}
          onShare={share}
          card={card}
          setCard={setCard}
        />
      ) : !file && !gifPick ? (
        <div className="space-y-3">
          {hasNativeGallery ? (
            <GalleryPicker
              key={mode}
              kind={isReelMode ? "videos" : "all"}
              max={mode === "post" ? CAROUSEL_MAX : 1}
              onPick={pickFiles}
              onBrowse={() => fileInput.current?.click()}
              onCamera={() => setCameraOpen(true)}
            />
          ) : (
            <DropZone onFiles={pickFiles} onBrowse={() => fileInput.current?.click()} mode={mode} />
          )}
          {!hasNativeGallery && (
            <button
              type="button"
              onClick={() => setCameraOpen(true)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-ink-soft py-3 text-sm font-medium text-white hover:bg-white/5"
            >
              <Camera className="h-4 w-4 text-rouge-400" />
              {t("create.openCamera")}
            </button>
          )}
          {mode === "post" && (
            <button
              type="button"
              onClick={() => setShowGifPicker(true)}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-ink-soft py-3 text-sm font-medium text-white hover:bg-white/5"
            >
              <Sparkles className="h-4 w-4 text-rouge-400" />
              {t("create.chooseGif")}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {gifMode ? (
            <div className="relative">
              <div className="flex max-h-[52vh] items-center justify-center overflow-hidden rounded-xl bg-black">
                <img
                  src={gifPick?.url || previewUrl}
                  alt={t("create.previewAlt")}
                  className="h-full w-full object-contain"
                />
              </div>
              <span className="absolute left-2 top-2 rounded-md bg-black/60 px-2 py-1 text-xs font-bold uppercase tracking-wide text-white backdrop-blur">
                GIF
              </span>
              <button
                onClick={() => reset()}
                disabled={busy}
                className="absolute right-2 top-2 rounded-lg bg-black/60 p-2 text-white backdrop-blur hover:bg-black/80"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : kind === "carousel" ? (
            <div className="relative">
              <div className="hide-scrollbar flex gap-2 overflow-x-auto rounded-xl bg-black p-2">
                {carouselUrls.map((u, i) => (
                  <img
                    key={i}
                    src={u}
                    alt=""
                    className="h-28 w-28 shrink-0 rounded-lg object-cover"
                  />
                ))}
              </div>
              <span className="absolute left-2 top-2 rounded-md bg-black/60 px-2 py-1 text-xs font-medium text-white backdrop-blur">
                {t("create.photosCount", { count: carouselUrls.length })}
              </span>
              <button
                onClick={() => reset()}
                disabled={busy}
                className="absolute right-2 top-2 rounded-lg bg-black/60 p-2 text-white backdrop-blur hover:bg-black/80"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : kind === "video" && sound ? (
            <div className="relative">
              <ReelMusicPreview
                videoUrl={previewUrl}
                clipStart={trimStart}
                clipEnd={trimEnd || vinfo?.duration || 0}
                cover={isReel || crop916}
                audioUrl={sound.audioUrl}
                soundStart={soundStart}
                onChangeStart={setSoundStart}
                title={sound.title}
                artist={sound.artist}
                peaks={sound.waveform}
              />
              <button
                onClick={() => reset()}
                disabled={busy}
                className="absolute left-2 top-2 rounded-lg bg-black/60 p-2 text-white backdrop-blur hover:bg-black/80"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="relative">
            <div
              className={cn(
                "flex items-center justify-center overflow-hidden rounded-xl bg-black",
                kind === "video" && (isReel || crop916)
                  ? "aspect-[9/16] max-h-[60vh]"
                  : kind === "image" && square
                    ? "aspect-[4/5] max-h-[52vh]"
                    : "max-h-[52vh]",
              )}
            >
              {kind === "image" && isStory ? (
                // Story: size the box to the image so drag positions are % of
                // the picture itself (matches the viewer on any screen).
                <div className="relative">
                  <img
                    src={previewUrl}
                    alt={t("create.previewAlt")}
                    className="block max-h-[52vh] max-w-full"
                  />
                  {storyTags.length > 0 && (
                    <TagStickers tags={storyTags} pos={storyTagPos} onMove={setStoryTagPos} />
                  )}
                </div>
              ) : kind === "image" ? (
                <img
                  src={previewUrl}
                  alt={t("create.previewAlt")}
                  className={cn("h-full w-full", square ? "object-cover" : "object-contain")}
                />
              ) : (
                <video
                  src={previewUrl}
                  className={cn(
                    "h-full w-full",
                    isReel || crop916 ? "object-cover" : "object-contain",
                  )}
                  controls
                  muted
                  loop
                  playsInline
                  onTimeUpdate={(e) => {
                    const el = e.currentTarget;
                    if (trimEnd && el.currentTime >= trimEnd) el.currentTime = trimStart;
                  }}
                />
              )}
              {processing && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                  <Loader2 className="h-6 w-6 animate-spin text-white" />
                </div>
              )}
            </div>

            {kind === "image" && (
              <button
                onClick={() => setEditing(true)}
                className="absolute right-12 top-2 flex items-center gap-1.5 rounded-lg bg-black/60 px-2.5 py-2 text-xs font-medium text-white backdrop-blur"
              >
                <Wand2 className="h-3.5 w-3.5" /> {t("create.editPhoto")}
              </button>
            )}

            {/* aspect / reel toggle (not for stories or reel mode) */}
            <div className={cn("absolute left-2 top-2 flex gap-2", (isStory || isReelMode) && "hidden")}>
              {kind === "image" ? (
                <button
                  onClick={() => setSquare((s) => !s)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium backdrop-blur",
                    square ? "bg-rouge-600 text-white" : "bg-black/60 text-white",
                  )}
                >
                  <Crop className="h-3.5 w-3.5" />
                  {square ? t("create.ratio11") : t("create.ratioOriginal")}
                </button>
              ) : (
                <button
                  onClick={() => reelAllowed && setIsReel((r) => !r)}
                  disabled={!reelAllowed}
                  title={reelAllowed ? "" : t("create.reelMaxTitle", { seconds: REEL_MAX_SECONDS })}
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium backdrop-blur disabled:opacity-50",
                    isReel ? "bg-rouge-600 text-white" : "bg-black/60 text-white",
                  )}
                >
                  <Film className="h-3.5 w-3.5" />
                  {isReel ? t("create.reel") : t("create.video")}
                </button>
              )}
            </div>

            <button
              onClick={() => reset()}
              disabled={busy}
              className="absolute right-2 top-2 rounded-lg bg-black/60 p-2 text-white backdrop-blur hover:bg-black/80"
            >
              <X className="h-4 w-4" />
            </button>

            {vinfo?.duration ? (
              <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white backdrop-blur">
                {formatDur(vinfo.duration)}
              </span>
            ) : null}
            </div>
          )}

          {tooBig && file && (
            <div className="flex items-center gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {t("create.largeFile", { size: formatBytes(file.size) })}
            </div>
          )}

          {kind === "video" && vinfo?.duration ? (
            <div className="space-y-2 rounded-lg bg-ink-soft p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium">
                  <Scissors className="h-3.5 w-3.5" /> {t("create.trim")}
                </span>
                <span className="text-ink-muted">
                  {formatDur(trimStart)} – {formatDur(trimEnd)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={vinfo.duration}
                step={0.1}
                value={trimStart}
                onChange={(e) => setTrimStart(Math.min(Number(e.target.value), trimEnd - 0.5))}
                className="w-full accent-rouge-500"
                aria-label={t("create.trimStart")}
              />
              <input
                type="range"
                min={0}
                max={vinfo.duration}
                step={0.1}
                value={trimEnd}
                onChange={(e) => setTrimEnd(Math.max(Number(e.target.value), trimStart + 0.5))}
                className="w-full accent-rouge-500"
                aria-label={t("create.trimEnd")}
              />
              <button
                onClick={() => setCrop916((c) => !c)}
                className={cn(
                  "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
                  crop916 ? "bg-rouge-600 text-white" : "bg-white/5 text-white hover:bg-white/10",
                )}
              >
                <Crop className="h-3.5 w-3.5" /> {crop916 ? t("create.crop916On") : t("create.cropTo916")}
              </button>
            </div>
          ) : null}

          <div>
            <MentionCaption
              className="input h-24 resize-none"
              placeholder={t("create.writeCaptionTag", "Write a caption… type @ to mention someone")}
              value={caption}
              maxLength={CAPTION_LIMIT}
              onChange={setCaption}
              disabled={busy}
            />
            <div className="mt-1 text-right text-xs text-ink-muted">
              {caption.length}/{CAPTION_LIMIT}
            </div>
          </div>

          {!isAd && <TagPeople value={storyTags} onChange={setStoryTags} disabled={busy} />}
          {isStory && kind === "image" && storyTags.length > 0 && (
            <p className="mt-1 text-xs text-ink-muted">Drag the tags on your photo to place them.</p>
          )}

          {!isStory && !isAd && (
            <label className="mt-3 flex items-center justify-between gap-3 text-sm">
              <span className="text-white">Also post to Nostr</span>
              <input
                type="checkbox"
                checked={mirror}
                onChange={(e) => {
                  setMirror(e.target.checked);
                  setMirrorPref(e.target.checked);
                }}
                className="h-5 w-5 accent-rouge-600"
              />
            </label>
          )}
          {!isStory && !isAd && bskySession && (
            <label className="mt-3 flex items-center justify-between gap-3 text-sm">
              <span className="text-white">
                Also post to Bluesky <span className="text-ink-muted">@{bskySession.handle}</span>
              </span>
              <input
                type="checkbox"
                checked={mirrorBsky}
                onChange={(e) => {
                  setMirrorBsky(e.target.checked);
                  setBskyMirrorPref(e.target.checked);
                }}
                className="h-5 w-5 accent-rouge-600"
              />
            </label>
          )}

          {!isStory && (
            <LocationAutocomplete value={location} onChange={setLocation} disabled={busy} />
          )}

          {musicAllowed && (
            <button
              type="button"
              onClick={() => setShowSounds(true)}
              disabled={busy}
              className="flex w-full items-center gap-3 rounded-lg bg-ink-soft px-3 py-2.5 text-left text-sm disabled:opacity-50"
            >
              <Music2 className="h-4 w-4 shrink-0 text-rouge-400" />
              {sound ? (
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{sound.title}</span>
                  <span className="text-ink-muted"> · {sound.artist || t("create.unknownArtist")}</span>
                </span>
              ) : (
                <span className="flex-1">{t("create.addSound")}</span>
              )}
              <span className="shrink-0 text-xs font-medium text-rouge-400">
                {sound ? t("create.changeSound") : t("create.browseSound")}
              </span>
            </button>
          )}

          {musicAllowed && kind !== "video" && sound && (
            <PhotoMusicPicker
              audioUrl={sound.audioUrl}
              soundStart={soundStart}
              onChangeStart={setSoundStart}
              onRemove={() => {
                setSound(null);
                setSoundStart(0);
              }}
              title={sound.title}
              artist={sound.artist}
              peaks={sound.waveform}
            />
          )}

          {subsEnabled() && kind === "image" && !isStory && !gifMode && !isAd && (
            <div className="flex items-start justify-between gap-3 rounded-lg bg-ink-soft px-3 py-2.5">
              <div className="flex min-w-0 items-start gap-2.5">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-rouge-400" />
                <div className="min-w-0">
                  <div className="text-sm font-medium">{t("subs.subscribersOnly")}</div>
                  <div className="text-xs text-ink-muted">{t("subs.subscribersOnlyDesc")}</div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={gated}
                onClick={() => setGated((v) => !v)}
                disabled={busy}
                className={cn(
                  "relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50",
                  gated ? "bg-rouge-600" : "bg-white/15",
                )}
              >
                <span
                  className={cn(
                    "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
                    gated ? "translate-x-5" : "translate-x-0",
                  )}
                />
              </button>
            </div>
          )}

          {!isStory && promoteEnabled() && (
            <div
              className={cn(
                "overflow-hidden rounded-lg border transition-colors",
                isAd ? "border-rouge-600/60 bg-rouge-600/10" : "border-transparent bg-ink-soft",
              )}
            >
              <div className="flex items-start justify-between gap-3 px-3 py-2.5">
                <div className="flex min-w-0 items-start gap-2.5">
                  <Rocket className="mt-0.5 h-4 w-4 shrink-0 text-rouge-400" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{t("create.runAsAd")}</div>
                    <div className="text-xs text-ink-muted">{t("create.runAsAdDesc")}</div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isAd}
                  onClick={() => setIsAd((v) => !v)}
                  disabled={busy}
                  className={cn(
                    "relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50",
                    isAd ? "bg-rouge-600" : "bg-white/15",
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
                      isAd ? "translate-x-5" : "translate-x-0",
                    )}
                  />
                </button>
              </div>

              {isAd && (
                <div className="space-y-2 border-t border-rouge-600/25 px-3 pb-3 pt-2.5">
                  <label className="block text-xs font-medium text-ink-muted">
                    {t("create.ctaLabel")}
                  </label>
                  <div className="flex gap-2">
                    <div className="relative shrink-0">
                      <select
                        className="input h-10 appearance-none pr-8 text-sm"
                        value={ctaAction}
                        onChange={(e) => setCtaAction(e.target.value)}
                        disabled={busy}
                        aria-label={t("create.ctaButton")}
                      >
                        {CTA_ACTIONS.map((a) => (
                          <option key={a} value={a}>
                            {t(`cta.${a}`)}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                    </div>
                    <input
                      type="url"
                      inputMode="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      className="input h-10 min-w-0 flex-1 text-sm"
                      placeholder={t("create.ctaUrlPlaceholder")}
                      value={ctaUrl}
                      onChange={(e) => setCtaUrl(e.target.value)}
                      disabled={busy}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="rounded-lg bg-ink-soft px-1">
            <OptionToggle
              label="NSFW (18+)"
              desc="Blurred until someone taps to view it. Use it for nudity, sexual or graphic content."
              checked={mature}
              onChange={setMature}
              disabled={busy}
            />
          </div>

          {!isStory && (
            <div className="overflow-hidden rounded-lg bg-ink-soft">
              <button
                type="button"
                onClick={() => setShowAdvanced((s) => !s)}
                className="flex w-full items-center justify-between px-3 py-2.5 text-sm font-medium"
              >
                {t("create.advanced")}
                <ChevronDown
                  className={cn("h-4 w-4 transition-transform", showAdvanced && "rotate-180")}
                />
              </button>
              {showAdvanced && (
                <div className="border-t border-ink-border/60 px-1 pb-1">
                  <OptionToggle
                    label={t("create.hideFromExplore", "Hide from Explore")}
                    desc={t(
                      "create.descHideFromExplore",
                      "Still on your profile, in followers' feeds and Reels — just not in Explore.",
                    )}
                    checked={hideExplore}
                    onChange={setHideExplore}
                    disabled={busy}
                  />
                  <OptionToggle
                    label={t("create.hideLikes")}
                    desc={t("create.descHideLikes")}
                    checked={hideLikes}
                    onChange={setHideLikes}
                    disabled={busy}
                  />
                  <OptionToggle
                    label={t("create.turnOffComments")}
                    desc={t("create.descNoComments")}
                    checked={noComments}
                    onChange={setNoComments}
                    disabled={busy}
                  />
                  <OptionToggle
                    label={t("create.turnOffMediaComments")}
                    desc={t("create.descNoMediaComments")}
                    checked={noMediaComments}
                    onChange={setNoMediaComments}
                    disabled={busy || noComments}
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <button className="btn-soft flex-1 py-3" onClick={reset} disabled={busy}>
              {t("common.change")}
            </button>
            <button
              className="btn-primary flex-[2] py-3"
              onClick={share}
              disabled={busy || processing}
            >
              {busy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {stage || t("common.posting")}
                </>
              ) : isAd ? (
                <>
                  <Rocket className="h-4 w-4" /> {t("create.createAd")}
                </>
              ) : (
                t("common.share")
              )}
            </button>
          </div>
        </div>
      )}

      {isStory && file && (kind === "image" || kind === "video") && previewUrl && (
        <StoryStudio
          source={{ kind, url: previewUrl, dur: vinfo?.duration }}
          ready={!processing}
          busyLabel={stage}
          onClose={() => !busy && reset()}
          onShare={async (edits) => {
            storyEditsRef.current = edits;
            await share();
          }}
        />
      )}

      {cameraOpen && !file && !isTextMode && (
        <CameraCapture
          onCapture={(f) => {
            setCameraOpen(false);
            void pickFiles([f]);
          }}
          onGallery={() => {
            setCameraOpen(false);
            // The in-app grid is already behind the camera on iOS.
            if (!hasNativeGallery) fileInput.current?.click();
          }}
          onClose={() => setCameraOpen(false)}
          modes={isReelMode ? "video" : mode === "post" ? "both" : "photo"}
          maxSeconds={isReelMode ? REEL_MAX_SECONDS : isStory ? 60 : REEL_MAX_SECONDS}
        />
      )}

      <input
        ref={fileInput}
        type="file"
        accept={isReelMode ? "video/*" : "image/*,video/*"}
        multiple={mode === "post"}
        className="hidden"
        onChange={(e) => pickFiles(e.target.files)}
      />

      {showSounds && (
        <SoundPicker
          selectedId={sound?.id}
          onSelect={(s) => {
            setSound(s);
            // Start the reel on the track's auto-detected hook by default.
            setSoundStart(s?.previewStart ?? 0);
          }}
          onClose={() => setShowSounds(false)}
        />
      )}

      {editing && previewUrl && (
        <PhotoEditor src={edited?.original ?? previewUrl} initial={edited?.edit} onSave={handleEdited} onClose={() => setEditing(false)} />
      )}

      {showGifPicker && (
        <GifPicker
          onSelect={(url, dims) => {
            // Switch to a GIPHY GIF: drop any pending file selection, keep caption.
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            moreUrls.forEach((u) => URL.revokeObjectURL(u));
            setFile(null);
            setPreviewUrl("");
            setIsGifFile(false);
            setGifDims(null);
            setMoreImages([]);
            setMoreUrls([]);
            setGifPick({ url, w: dims?.w, h: dims?.h });
          }}
          onClose={() => setShowGifPicker(false)}
        />
      )}
    </Modal>
  );
}

function OptionToggle({
  label,
  desc,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  desc: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-2 py-2.5">
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        <div className="text-xs text-ink-muted">{desc}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50",
          checked ? "bg-rouge-600" : "bg-white/15",
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
            checked ? "translate-x-5" : "translate-x-0",
          )}
        />
      </button>
    </div>
  );
}

/**
 * X / Threads-style text composer. Each segment is one post; multiple segments
 * post as a connected thread (self-reply chain). Single-wallet users can build
 * threads; extension wallets get a single post (we can't read back the new post
 * id to chain replies through the extension bridge).
 */
function ThreadComposer({
  segments,
  setSegments,
  allowThread,
  busy,
  stage,
  onShare,
  card,
  setCard,
}: {
  segments: string[];
  setSegments: React.Dispatch<React.SetStateAction<string[]>>;
  allowThread: boolean;
  busy: boolean;
  stage: string;
  onShare: () => void;
  card: CardState;
  setCard: (c: CardState) => void;
}) {
  const { t } = useTranslation();
  const { address, publicKey } = useAuth();
  const profile = useMyProfile();

  const filled = segments.filter((s) => s.trim()).length;
  const canShare = filled > 0 && !busy;
  const isThread = segments.length > 1;

  function update(i: number, value: string) {
    setSegments((prev) => prev.map((s, idx) => (idx === i ? value : s)));
  }
  function add() {
    setSegments((prev) =>
      prev.length >= THREAD_MAX ? prev : [...prev, ""],
    );
  }
  function remove(i: number) {
    setSegments((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== i)));
  }

  return (
    <div className="space-y-1">
      {segments.map((seg, i) => {
        const last = i === segments.length - 1;
        return (
          <div key={i} className="flex gap-3">
            {/* avatar rail + thread connector */}
            <div className="flex flex-col items-center">
              <Avatar
                refUri={profile?.avatarRef}
                seed={publicKey || address}
                name={profile?.name}
                size={38}
              />
              {!last && <div className="mt-1 w-0.5 flex-1 rounded-full bg-ink-border" />}
            </div>

            <div className="min-w-0 flex-1 pb-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">
                  {profile?.name || t("create.you")}
                </span>
                {isThread && (
                  <button
                    onClick={() => remove(i)}
                    disabled={busy}
                    className="text-ink-muted hover:text-rouge-400 disabled:opacity-50"
                    aria-label={t("create.removeFromThread")}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
              <textarea
                autoFocus={last}
                className="mt-0.5 w-full resize-none border-0 bg-transparent p-0 text-[15px] leading-relaxed outline-none placeholder:text-ink-muted focus:ring-0"
                rows={i === 0 ? 4 : 3}
                placeholder={
                  i === 0
                    ? isThread
                      ? t("create.startThread")
                      : t("create.whatsHappening")
                    : t("create.addAnotherPost")
                }
                value={seg}
                maxLength={POST_BODY_LIMIT}
                onChange={(e) => update(i, e.target.value)}
                disabled={busy}
                autoCapitalize="sentences"
                autoCorrect="on"
                spellCheck
              />
              <div className="mt-1 text-right text-xs text-ink-muted">
                {seg.length}/{POST_BODY_LIMIT}
              </div>
              {/* On a background the words become a picture, which has no link card. */}
              {(isThread || !cardActive(card)) && <LinkCardDraft text={seg} className="mt-2" />}
            </div>
          </div>
        );
      })}

      {!isThread && (
        <TextCardPicker text={segments[0]} card={card} onChange={setCard} disabled={busy} />
      )}

      {allowThread && !cardActive(card) && (
        <button
          type="button"
          onClick={add}
          disabled={busy || segments.length >= THREAD_MAX || !segments[segments.length - 1].trim()}
          className="flex items-center gap-2 pl-[7px] text-sm font-medium text-rouge-400 hover:text-rouge-300 disabled:opacity-40"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full border border-ink-border">
            <Plus className="h-3.5 w-3.5" />
          </span>
          {t("create.addToThread")}
        </button>
      )}

      <div className="pt-4">
        <button
          className="btn-primary w-full py-3"
          onClick={onShare}
          disabled={!canShare}
        >
          {busy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {stage || t("common.posting")}
            </>
          ) : isThread ? (
            t("create.postThread", { count: filled })
          ) : (
            t("create.postBtn")
          )}
        </button>
      </div>
    </div>
  );
}

function DropZone({
  onFiles,
  onBrowse,
  mode,
}: {
  onFiles: (files: FileList | File[]) => void;
  onBrowse: () => void;
  mode: CreateMode;
}) {
  const { t } = useTranslation();
  const [drag, setDrag] = useState(false);
  const copy =
    mode === "story"
      ? { icon: ImagePlus, title: t("create.dropStoryTitle"), sub: t("create.dropStorySub") }
      : mode === "reel"
        ? { icon: Film, title: t("create.dropReelTitle"), sub: t("create.dropReelSub") }
        : {
            icon: ImagePlus,
            // No drag and drop on a phone.
            title: isNative ? t("create.dropTapTitle") : t("create.dropDefaultTitle"),
            sub: isNative ? t("create.dropTapSub") : t("create.dropDefaultSub"),
          };
  const Icon = copy.icon;
  return (
    <button
      onClick={onBrowse}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (e.dataTransfer.files?.length) onFiles(e.dataTransfer.files);
      }}
      className={cn(
        "flex w-full flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed py-16 transition-colors",
        drag ? "border-rouge-500 bg-rouge-500/5" : "border-ink-border hover:border-ink-muted",
      )}
    >
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-rouge-600/15 text-rouge-400">
        <Icon className="h-8 w-8" />
      </div>
      <div className="text-center">
        <p className="font-medium">{copy.title}</p>
        <p className="text-sm text-ink-muted">{copy.sub}</p>
      </div>
    </button>
  );
}

function formatDur(sec: number): string {
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
}

function needsFunds(error?: string): boolean {
  if (!error) return false;
  const e = error.toLowerCase();
  return (
    e.includes("balance") ||
    e.includes("fund") ||
    e.includes("insufficient") ||
    e.includes("fee")
  );
}
