import { useMemo, useState } from "react";
import { encode, QrCodeDataType } from "uqr";
import { Check, Copy, Share2, UserPlus } from "lucide-react";
import Modal from "./Modal";
import Avatar from "./Avatar";
import Logo from "./Logo";
import { useToast } from "./Toast";
import { shareLink, shareOrigin } from "@/lib/native";

/** A profile's public link: rougee.app/<username>, else rougee.app/u/<address>. */
export function profileUrl(address: string, username?: string | null): string {
  return username ? `${shareOrigin()}/${username}` : `${shareOrigin()}/u/${address}`;
}

/**
 * The link to share or copy. Without a username it also carries the public
 * key, so a brand-new account with no on-chain activity yet still opens. (Too
 * long for a QR code, which uses profileUrl.)
 */
export function profileShareUrl(address: string, username?: string | null, pubkey?: string): string {
  return username || !pubkey ? profileUrl(address, username) : `${shareOrigin()}/u/${address}?pk=${pubkey}`;
}

/** Your profile link for inviting people: whoever joins from it counts as yours. */
export function inviteUrl(address: string, username?: string | null, pubkey?: string): string {
  const url = profileShareUrl(address, username, pubkey);
  return username ? `${url}?ref=${encodeURIComponent(username)}` : url;
}

export const INVITE_TEXT =
  "Join me on RouGee: a social app where your posts are yours, on-chain, and reach Bluesky and Nostr too.";

/** Invite someone to RouGee with your profile link (OS share sheet, else copy). */
export async function shareInvite(url: string): Promise<"shared" | "copied"> {
  if (await shareLink(url, "Join me on RouGee", INVITE_TEXT)) return "shared";
  await navigator.clipboard.writeText(`${INVITE_TEXT} ${url}`);
  return "copied";
}

/** Two hues derived from the address, so every profile's code looks its own. */
function huesFor(seed: string): [number, number] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (Math.imul(h, 31) + seed.charCodeAt(i)) | 0;
  // Neon range only (cyan → blue → purple → magenta → pink), so every code is
  // unique but still on-brand.
  const a = 180 + (Math.abs(h) % 150);
  return [a, (a + 40 + (Math.abs(h >> 9) % 60)) % 360];
}

/**
 * The QR code itself: rounded dots and finder eyes in the profile's own
 * gradient, on white (dark-on-light scans best), with the avatar in the middle.
 * High error correction (H) leaves room for the avatar.
 */
export function QrCode({
  value,
  seed,
  avatar,
  name,
  size = 260,
}: {
  value: string;
  seed: string;
  avatar?: string;
  name?: string;
  size?: number;
}) {
  const [h1, h2] = huesFor(seed);
  const qr = useMemo(() => encode(value, { ecc: "H", border: 0 }), [value]);
  const n = qr.size;
  // Leave the middle ~22% clear for the avatar.
  const hole = Math.ceil(n * 0.22) | 1;
  const lo = Math.floor((n - hole) / 2);
  const hi = lo + hole;
  const gid = `qrg-${h1}-${h2}`;

  const dots: JSX.Element[] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      if (!qr.data[y][x] || qr.types[y][x] === QrCodeDataType.Position) continue;
      if (x >= lo && x < hi && y >= lo && y < hi) continue;
      dots.push(<rect key={`${x}-${y}`} x={x + 0.04} y={y + 0.04} width={0.92} height={0.92} rx={0.3} />);
    }
  const eyes = [
    [0, 0],
    [n - 7, 0],
    [0, n - 7],
  ].map(([x, y]) => (
    <g key={`${x}-${y}`}>
      <rect x={x + 0.5} y={y + 0.5} width={6} height={6} rx={1.8} fill="none" stroke={`url(#${gid})`} strokeWidth={1} />
      <rect x={x + 2} y={y + 2} width={3} height={3} rx={0.9} fill={`url(#${gid})`} />
    </g>
  ));
  const avatarPx = (hole / n) * size * 0.86;

  return (
    <div className="relative rounded-[28px] bg-white p-5" style={{ width: size + 40 }}>
      <svg viewBox={`0 0 ${n} ${n}`} width={size} height={size} role="img" aria-label={`QR code for ${value}`}>
        <defs>
          {/* One gradient across the whole code (not per dot). Dark enough for
              strong contrast on white, so cameras read it easily. */}
          <linearGradient id={gid} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={n} y2={n}>
            <stop offset="0%" stopColor={`hsl(${h1} 90% 28%)`} />
            <stop offset="100%" stopColor={`hsl(${h2} 90% 26%)`} />
          </linearGradient>
        </defs>
        <g fill={`url(#${gid})`}>{dots}</g>
        {eyes}
      </svg>
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white p-1">
        <Avatar refUri={avatar} seed={seed} name={name} size={Math.round(avatarPx)} />
      </div>
    </div>
  );
}

/** Full-screen sheet: the profile's QR card plus Share / Copy / Invite. */
export default function ProfileQrSheet({
  address,
  pubkey,
  username,
  name,
  avatar,
  isMe,
  onClose,
}: {
  address: string;
  pubkey?: string;
  username?: string | null;
  name?: string;
  avatar?: string;
  isMe: boolean;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const url = profileUrl(address, username);
  const link = profileShareUrl(address, username, pubkey);
  const [h1, h2] = huesFor(address);
  const label = username ? `@${username}` : `${address.slice(0, 10)}…${address.slice(-4)}`;

  return (
    <Modal onClose={onClose} title={isMe ? "Your QR code" : "Profile QR code"}>
      <div className="flex flex-col items-center gap-4 pb-2">
        <div
          className="flex w-full flex-col items-center gap-4 rounded-3xl p-5"
          style={{
            background: `radial-gradient(120% 80% at 0% 0%, hsl(${h1} 90% 55% / 0.45), transparent 60%), radial-gradient(120% 80% at 100% 100%, hsl(${h2} 90% 55% / 0.4), transparent 60%), #0b0b10`,
          }}
        >
          <QrCode value={url} seed={address} avatar={avatar} name={name} size={232} />
          <div className="text-center leading-tight">
            <div className="text-lg font-bold">{name || label}</div>
            {name && <div className="text-sm text-white/70">{label}</div>}
          </div>
          <Logo size={22} withWordmark />
        </div>
        <p className="text-center text-xs text-ink-muted">
          Point a phone camera at the code to open this profile in RouGee.
        </p>
        <div className="flex w-full gap-2">
          <button
            className="btn-soft flex-1 py-3"
            onClick={async () => {
              await navigator.clipboard.writeText(link);
              setCopied(true);
              toast("Link copied", "success");
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />} Copy link
          </button>
          <button
            className="btn-soft flex-1 py-3"
            onClick={async () => {
              if (!(await shareLink(link, name || label))) {
                await navigator.clipboard.writeText(link);
                toast("Link copied", "success");
              }
            }}
          >
            <Share2 className="h-4 w-4" /> Share
          </button>
        </div>
        {isMe && (
          <button
            className="btn-primary w-full py-3"
            onClick={async () => {
              if ((await shareInvite(link)) === "copied") toast("Invite copied, paste it anywhere", "success");
            }}
          >
            <UserPlus className="h-4 w-4" /> Invite friends to RouGee
          </button>
        )}
      </div>
    </Modal>
  );
}
