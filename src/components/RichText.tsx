import { Link } from "react-router-dom";
import SmartLink from "./SmartLink";
import { tokenize } from "@/lib/textTokens";

/**
 * Renders post text with #hashtags, @mentions and http(s) URLs linkified in a
 * single pass. Hashtags link to their tag page, mentions to the handle's
 * profile (/@handle), URLs open externally. Plain text is emitted verbatim
 * (whitespace/newlines preserved by the caller's `whitespace-pre-wrap`).
 */
/** A link as shown in text: no https://, and long ones cut (tapping opens the full link). */
function shortLink(url: string): string {
  const s = url.replace(/^https?:\/\/(?:www\.)?/i, "");
  return s.length > 38 ? `${s.slice(0, 35)}…` : s;
}

export default function RichText({ text }: { text: string }) {
  return (
    <>
      {tokenize(text).map((tok, i) => {
        if (tok.kind === "tag") {
          return (
            <Link
              key={i}
              to={`/tag/${encodeURIComponent(tok.value.slice(1).toLowerCase())}`}
              className="text-rouge-400 hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              {tok.value}
            </Link>
          );
        }
        if (tok.kind === "mention") {
          return (
            <Link
              key={i}
              to={`/@${tok.value.toLowerCase()}`}
              className="text-rouge-400 hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              @{tok.value}
            </Link>
          );
        }
        if (tok.kind === "url") {
          return (
            <SmartLink key={i} href={tok.href} className="text-rouge-400 hover:underline">
              {shortLink(tok.value)}
            </SmartLink>
          );
        }
        if (tok.kind === "nostr") {
          // nostr:npub… / nostr:note… → the in-app profile or note.
          const ent = tok.value.slice(6);
          return (
            <SmartLink key={i} href={tok.value} className="text-rouge-400 hover:underline">
              {ent.startsWith("npub") || ent.startsWith("nprofile") ? "@" : ""}
              {ent.slice(0, 12)}…
            </SmartLink>
          );
        }
        return <span key={i}>{tok.value}</span>;
      })}
    </>
  );
}
