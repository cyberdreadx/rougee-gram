import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera, Loader2, Link2, Plus, X, Lock } from "lucide-react";
import Modal from "./Modal";
import Avatar from "./Avatar";
import { useToast } from "./Toast";
import { useUpdateProfile } from "@/hooks/useProfile";
import type { Profile } from "@/lib/profile";
import { processImage } from "@/lib/image";
import { putImage, feedImageWidth } from "@/lib/media";
import MediaImage from "./MediaImage";
import {
  NAME_LIMIT,
  BIO_LIMIT,
  PROFILE_LINKS_MAX,
  LINK_LABEL_LIMIT,
  normalizeLinkUrl,
  type ProfileLink,
} from "@/lib/envelope";
import { subsEnabled } from "@/lib/subs";

/** Size caps for animated GIFs, which are uploaded without re-encoding. */
const AVATAR_GIF_MAX = 4 * 1024 * 1024;
const BANNER_GIF_MAX = 8 * 1024 * 1024;

const isGif = (f: File) => f.type === "image/gif" || /\.gif$/i.test(f.name);

function gifWithinLimit(f: File, max: number): File {
  if (f.size > max) {
    throw new Error(
      `That GIF is ${(f.size / 1024 / 1024).toFixed(1)} MB — the limit is ${max / 1024 / 1024} MB. Try a shorter or smaller one.`,
    );
  }
  return f;
}

export default function EditProfile({
  profile,
  onClose,
}: {
  profile: Profile;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const update = useUpdateProfile();
  const fileInput = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(profile.name);
  const [bio, setBio] = useState(profile.bio);
  const [avatarRef, setAvatarRef] = useState(profile.avatarRef);
  const [localPreview, setLocalPreview] = useState("");
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [bannerRef, setBannerRef] = useState(profile.bannerRef);
  const [localBanner, setLocalBanner] = useState("");
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [bannerPos, setBannerPos] = useState(profile.bannerPos ?? 50);
  const bannerInput = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{ startY: number; startPos: number; h: number } | null>(null);
  const hasBanner = Boolean(bannerRef || localBanner);

  // Drag the cover up/down to choose which part shows (object-position Y).
  function onBannerPointerDown(e: React.PointerEvent) {
    if (!hasBanner) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startPos: bannerPos, h: el.clientHeight || 96 };
  }
  function onBannerPointerMove(e: React.PointerEvent) {
    const d = dragRef.current;
    if (!d) return;
    // Drag down → reveal the top of the image → object-position moves toward 0.
    const next = d.startPos - ((e.clientY - d.startY) / d.h) * 100;
    setBannerPos(Math.max(0, Math.min(100, next)));
  }
  function endBannerDrag() {
    dragRef.current = null;
  }
  const [links, setLinks] = useState<ProfileLink[]>(profile.links);
  const [subPrice, setSubPrice] = useState(profile.subPrice ? String(profile.subPrice) : "");

  function updateLink(i: number, patch: Partial<ProfileLink>) {
    setLinks((ls) => ls.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }
  function addLink() {
    setLinks((ls) => (ls.length >= PROFILE_LINKS_MAX ? ls : [...ls, { url: "" }]));
  }
  function removeLink(i: number) {
    setLinks((ls) => ls.filter((_, idx) => idx !== i));
  }

  async function pickAvatar(f: File | null) {
    if (!f) return;
    setUploadingAvatar(true);
    try {
      setLocalPreview(URL.createObjectURL(f));
      // Animated GIFs upload as-is: redrawing on a canvas keeps only the first
      // frame. The round frame crops it visually (object-cover).
      const media = isGif(f)
        ? await putImage(gifWithinLimit(f, AVATAR_GIF_MAX), "avatar")
        : await putImage(
            (await processImage(f, { square: true, maxSize: 400, quality: 0.85 })).blob,
            "avatar",
          );
      setAvatarRef(media.ref);
    } catch (e) {
      toast(e instanceof Error ? e.message : t("edit.avatarUploadFailed"), "error");
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function pickBanner(f: File | null) {
    if (!f) return;
    setUploadingBanner(true);
    try {
      setLocalBanner(URL.createObjectURL(f));
      // Wide cover — downscale to a reasonable width, keep aspect (no square crop).
      const media = isGif(f)
        ? await putImage(gifWithinLimit(f, BANNER_GIF_MAX), "banner")
        : await putImage((await processImage(f, { maxSize: 1280, quality: 0.82 })).blob, "banner");
      setBannerRef(media.ref);
      setBannerPos(50); // a fresh image starts centered

    } catch (e) {
      toast(e instanceof Error ? e.message : t("edit.avatarUploadFailed"), "error");
    } finally {
      setUploadingBanner(false);
    }
  }

  function save() {
    // Drop blank rows; reject any non-empty URL that isn't a valid http(s) link.
    const filled = links.filter((l) => (l.url || "").trim());
    const bad = filled.find((l) => !normalizeLinkUrl(l.url));
    if (bad) {
      toast(t("edit.invalidLink", { url: bad.url }), "error");
      return;
    }
    const price = Math.max(0, Math.floor(Number(subPrice) || 0));
    update.mutate(
      {
        name,
        bio,
        avatarRef,
        bannerRef,
        bannerPos,
        links: filled,
        vfy: profile.vfy,
        pins: profile.pins, // preserve pins across profile edits
        subPrice: price,
      },
      {
        onSuccess: () => {
          toast(t("edit.saved"), "success");
          onClose();
        },
        onError: (e) =>
          toast(e instanceof Error ? e.message : t("edit.saveFailed"), "error"),
      },
    );
  }

  return (
    <Modal onClose={onClose} title={t("edit.title")} maxWidth="max-w-md">
      <div className="space-y-4">
        {/* cover / banner — drag up/down to reposition how it sits */}
        <div
          className={`relative h-24 w-full overflow-hidden rounded-xl bg-ink-soft ${
            hasBanner ? "cursor-grab touch-none active:cursor-grabbing" : ""
          }`}
          onPointerDown={onBannerPointerDown}
          onPointerMove={onBannerPointerMove}
          onPointerUp={endBannerDrag}
          onPointerCancel={endBannerDrag}
        >
          {localBanner ? (
            <img
              src={localBanner}
              alt=""
              draggable={false}
              className="h-full w-full select-none object-cover"
              style={{ objectPosition: `50% ${bannerPos}%` }}
            />
          ) : bannerRef ? (
            <MediaImage
              width={feedImageWidth()}
              refUri={bannerRef}
              alt=""
              className="h-full w-full select-none object-cover"
              style={{ objectPosition: `50% ${bannerPos}%` }}
            />
          ) : (
            <button
              type="button"
              onClick={() => bannerInput.current?.click()}
              disabled={uploadingBanner}
              className="flex h-full w-full items-center justify-center text-xs text-ink-muted"
            >
              {t("edit.addCover")}
            </button>
          )}

          {hasBanner && (
            <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] text-white backdrop-blur">
              {t("edit.dragToReposition")}
            </span>
          )}

          <button
            type="button"
            onClick={() => bannerInput.current?.click()}
            disabled={uploadingBanner}
            className="absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-rouge-600 text-white ring-2 ring-ink-card"
            aria-label={hasBanner ? t("edit.changePhoto") : t("edit.addCover")}
          >
            {uploadingBanner ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Camera className="h-3.5 w-3.5" />
            )}
          </button>

          {hasBanner && (
            <button
              type="button"
              onClick={() => {
                setBannerRef("");
                setLocalBanner("");
                setBannerPos(50);
              }}
              className="absolute right-2 top-2 rounded-full bg-black/60 p-1 text-white"
              aria-label={t("common.remove")}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-col items-center gap-2">
          <button
            className="relative"
            onClick={() => fileInput.current?.click()}
            disabled={uploadingAvatar}
          >
            {localPreview ? (
              <img
                src={localPreview}
                alt={t("edit.avatarPreview")}
                className="h-20 w-20 rounded-full object-cover"
              />
            ) : (
              <Avatar refUri={avatarRef} seed={profile.pubkey} name={name} size={80} />
            )}
            <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full bg-rouge-600 text-white ring-2 ring-ink-card">
              {uploadingAvatar ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Camera className="h-3.5 w-3.5" />
              )}
            </span>
          </button>
          <button
            className="text-xs text-rouge-400 hover:underline"
            onClick={() => fileInput.current?.click()}
          >
            {t("edit.changePhoto")}
          </button>
        </div>

        <div>
          <label className="label">{t("edit.displayName")}</label>
          <input
            className="input"
            value={name}
            maxLength={NAME_LIMIT}
            placeholder={t("edit.yourName")}
            onChange={(e) => setName(e.target.value)}
            autoCapitalize="words"
            autoCorrect="on"
            spellCheck
          />
        </div>

        <div>
          <label className="label">{t("edit.bio")}</label>
          <textarea
            className="input h-24 resize-none"
            value={bio}
            maxLength={BIO_LIMIT}
            placeholder={t("edit.bioPlaceholder")}
            onChange={(e) => setBio(e.target.value)}
            autoCapitalize="sentences"
            autoCorrect="on"
            spellCheck
          />
          <div className="mt-1 text-right text-xs text-ink-muted">
            {bio.length}/{BIO_LIMIT}
          </div>
        </div>

        <div>
          <label className="label flex items-center gap-1.5">
            <Link2 className="h-3.5 w-3.5" /> {t("edit.links")}
          </label>
          <div className="space-y-2">
            {links.map((l, i) => (
              <div key={i} className="rounded-xl border border-ink-border bg-ink-soft p-2.5">
                <div className="flex items-center gap-2">
                  <input
                    className="input flex-1"
                    value={l.url}
                    inputMode="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={t("edit.linkUrl")}
                    onChange={(e) => updateLink(i, { url: e.target.value })}
                  />
                  <button
                    className="btn-ghost h-9 w-9 shrink-0 p-0"
                    onClick={() => removeLink(i)}
                    aria-label={t("edit.removeLink")}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <input
                  className="input mt-2"
                  value={l.label ?? ""}
                  maxLength={LINK_LABEL_LIMIT}
                  placeholder={t("edit.linkLabel")}
                  onChange={(e) => updateLink(i, { label: e.target.value })}
                />
              </div>
            ))}
          </div>
          {links.length < PROFILE_LINKS_MAX && (
            <button
              className="btn-soft mt-2 w-full justify-center gap-1.5 py-2 text-sm"
              onClick={addLink}
            >
              <Plus className="h-4 w-4" /> {t("edit.addLink")}
            </button>
          )}
        </div>

        {subsEnabled() && (
          <div>
            <label className="label flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-rouge-400" /> {t("subs.monthlyPrice")}
            </label>
            <div className="relative">
              <input
                className="input w-full pr-14"
                type="number"
                inputMode="numeric"
                min={0}
                placeholder="0"
                value={subPrice}
                onChange={(e) => setSubPrice(e.target.value)}
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-ink-muted">
                XRGE
              </span>
            </div>
            <p className="mt-1 text-xs text-ink-muted">{t("subs.monthlyPriceHint")}</p>
          </div>
        )}

        <button
          className="btn-primary w-full py-3"
          onClick={save}
          disabled={update.isPending || uploadingAvatar || uploadingBanner}
        >
          {update.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : t("common.save")}
        </button>
        <p className="text-center text-xs text-ink-muted">
          {t("edit.publishedNote")}
        </p>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => pickAvatar(e.target.files?.[0] ?? null)}
      />
      <input
        ref={bannerInput}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => pickBanner(e.target.files?.[0] ?? null)}
      />
    </Modal>
  );
}
