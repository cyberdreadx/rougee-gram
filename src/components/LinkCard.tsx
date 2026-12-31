import { useQuery } from "@tanstack/react-query";
import { firstUrl } from "@/lib/textTokens";
import { internalRoute } from "@/lib/internalLinks";
import { fetchLinkPreview, linkPreviewsEnabled, songIdFromUrl } from "@/lib/linkPreview";
import { proxiedImage } from "@/lib/imageProxy";
import { looksAdultText } from "@/lib/nostrReels";
import { useAdultMode } from "@/lib/contentPrefs";
import { useAfterFirstPaint } from "@/lib/idle";
import SmartLink from "./SmartLink";
import SongCard from "./SongCard";

/**
 * The card under a text post for the first link in it: a playable song for
 * qRougee tracks, otherwise the page's picture and title. Renders nothing for
 * links that open inside RouGee, or when there's nothing to show.
 */
export default function LinkCard({ text, className }: { text: string; className?: string }) {
  const url = firstUrl(text);
  if (!url || internalRoute(url)) return null;
  const song = songIdFromUrl(url);
  return (
    <div className={className} onClick={(e) => e.stopPropagation()}>
      {song ? <SongCard id={song} href={url} fallback={<WebCard url={url} />} /> : <WebCard url={url} />}
    </div>
  );
}

function WebCard({ url }: { url: string }) {
  const settled = useAfterFirstPaint();
  const adultMode = useAdultMode();
  const { data } = useQuery({
    queryKey: ["link-preview", url],
    enabled: settled && linkPreviewsEnabled(),
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: false,
    queryFn: () => fetchLinkPreview(url),
  });
  if (!data) return null;
  if (adultMode !== "show" && (data.adult || looksAdultText(`${data.title}\n${data.description}`))) return null;

  // Pictures only ever come through the image proxy: loading one straight from
  // the site would tell it who saw the post.
  const src = proxiedImage(data.image || undefined, 600);
  const image = src && src !== data.image ? src : undefined;
  const host = new URL(url).hostname.replace(/^www\./, "");
  return (
    <SmartLink href={url} className="block overflow-hidden rounded-xl border border-ink-border hover:bg-white/[0.03]">
      {image && (
        <img
          src={image}
          alt=""
          loading="lazy"
          className="aspect-[1.91/1] w-full bg-ink-soft object-cover"
          onError={(e) => e.currentTarget.remove()}
        />
      )}
      <div className="px-3 py-2">
        <div className="truncate text-[11px] text-ink-muted">{data.site && data.site !== data.title ? `${data.site} · ${host}` : host}</div>
        <div className="line-clamp-2 break-words text-sm font-semibold">{data.title}</div>
        {data.description && <div className="line-clamp-2 break-words text-xs text-ink-muted">{data.description}</div>}
      </div>
    </SmartLink>
  );
}
