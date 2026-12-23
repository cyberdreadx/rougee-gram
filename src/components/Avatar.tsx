import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { resolveMediaUrl, displayWidth } from "@/lib/media";
import { proxiedImage } from "@/lib/imageProxy";
import { cn, colorFromString } from "@/lib/utils";

interface Props {
  /** Avatar media reference URI, or "" for the gradient fallback. */
  refUri?: string;
  /** Seed for the fallback color + initial (address or handle). */
  seed: string;
  name?: string;
  size?: number;
  className?: string;
  ring?: boolean;
  /** `refUri` is someone's original file on the web (Nostr): load a small copy. */
  resize?: boolean;
}

export default function Avatar({
  refUri,
  seed,
  name,
  size = 40,
  className,
  ring,
  resize,
}: Props) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (refUri) {
      // Request an avatar-sized variant, not the full upload.
      resolveMediaUrl(refUri, displayWidth(size)).then(
        (u) => active && setUrl(resize && u ? proxiedImage(u, size) ?? u : u),
      );
    } else {
      setUrl(null);
    }
    return () => {
      active = false;
    };
  }, [refUri]);

  const initial = (name || seed || "?").replace(/^rouge1/, "").charAt(0).toUpperCase();

  return (
    <div
      className={cn(
        "relative shrink-0 overflow-hidden rounded-full",
        ring && "ring-2 ring-rouge-500 ring-offset-2 ring-offset-ink",
        className,
      )}
      style={{ width: size, height: size }}
    >
      {url ? (
        <img
          src={url}
          alt={name ?? t("common.avatar")}
          className="h-full w-full object-cover"
          // The resized copy may fail where the original works; then the initial.
          onError={() => setUrl(refUri && url !== refUri && /^https:/.test(refUri) ? refUri : null)}
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center font-semibold text-white"
          style={{
            background: `linear-gradient(135deg, ${colorFromString(seed)}, #0b1f3a)`,
            fontSize: size * 0.42,
          }}
        >
          {initial}
        </div>
      )}
    </div>
  );
}
