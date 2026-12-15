import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { internalRoute } from "@/lib/internalLinks";

/**
 * A link that stays inside RouGee when it can: Bluesky / Nostr web links (and
 * our own domain) open the in-app screen; anything else opens externally.
 */
export default function SmartLink({
  href,
  className,
  children,
  rel = "noopener noreferrer",
}: {
  href: string;
  className?: string;
  children: ReactNode;
  rel?: string;
}) {
  const to = internalRoute(href);
  if (to)
    return (
      <Link to={to} className={className} onClick={(e) => e.stopPropagation()}>
        {children}
      </Link>
    );
  return (
    <a href={href} target="_blank" rel={rel} className={className} onClick={(e) => e.stopPropagation()}>
      {children}
    </a>
  );
}
