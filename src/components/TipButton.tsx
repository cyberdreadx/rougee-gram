import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Coins, Loader2 } from "lucide-react";
import { useTip } from "@/hooks/useSocial";
import { useAuth } from "@/store/auth";
import { useToast } from "./Toast";
import Modal from "./Modal";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";
import { isNativeIOS } from "@/lib/native";

const PRESETS = [1, 5, 10, 50];
const TIP_FEE = 1; // XRGE network fee per transfer

/**
 * Tip a creator XRGE (on-chain value transfer). Renders nothing when the target
 * is the signed-in user or has no resolvable address.
 */
export default function TipButton({
  toAddress,
  toName,
  postId,
  variant = "icon",
  className,
  iconClassName = "h-6 w-6",
  label,
  royaltyAddress,
  royaltyName,
  royaltyBps,
}: {
  /** Recipient rouge address. */
  toAddress?: string;
  /** Display name for the recipient (falls back to the address). */
  toName?: string;
  /** When set, the tip is attributed to this post so its total updates. */
  postId?: string;
  variant?: "icon" | "button" | "pill";
  className?: string;
  iconClassName?: string;
  /** Override the trigger label (button/pill variants). */
  label?: string;
  /** Route a share of the tip to a track's artist (reel royalty split). */
  royaltyAddress?: string;
  royaltyName?: string;
  royaltyBps?: number;
}) {
  const { t } = useTranslation();
  const { address } = useAuth();
  const [open, setOpen] = useState(false);

  if (!toAddress || toAddress === address) return null;
  // iOS app: tips go to a person (their profile), never attached to a post or
  // track. App Review treats tips on content as paying for it (3.1.1).
  if (isNativeIOS && (postId || royaltyAddress)) return null;

  return (
    <>
      {variant === "icon" ? (
        <button
          onClick={() => setOpen(true)}
          data-tip="tip"
          className={cn("text-white transition-transform hover:text-ink-muted active:scale-90", className)}
          aria-label={t("tip.tip")}
        >
          <Coins className={iconClassName} />
        </button>
      ) : variant === "pill" ? (
        <button
          onClick={() => setOpen(true)}
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-full bg-rouge-600/90 px-2.5 py-1 text-xs font-medium text-white backdrop-blur transition-colors hover:bg-rouge-600",
            className,
          )}
        >
          <Coins className="h-3.5 w-3.5" /> {label ?? t("tip.tip")}
        </button>
      ) : (
        <button onClick={() => setOpen(true)} className={cn("btn-soft", className)}>
          <Coins className="h-4 w-4" /> {label ?? t("tip.tip")}
        </button>
      )}
      {open && (
        <TipModal
          toAddress={toAddress}
          toName={toName}
          postId={postId}
          royaltyAddress={royaltyAddress}
          royaltyName={royaltyName}
          royaltyBps={royaltyBps}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function TipModal({
  toAddress,
  toName,
  postId,
  royaltyAddress,
  royaltyName,
  royaltyBps,
  onClose,
}: {
  toAddress: string;
  toName?: string;
  postId?: string;
  royaltyAddress?: string;
  royaltyName?: string;
  royaltyBps?: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { balance, refreshBalance } = useAuth();
  const { toast } = useToast();
  const tip = useTip();
  const [amount, setAmount] = useState(5);

  // A royalty split sends two on-chain transfers → two network fees.
  const split =
    !!royaltyAddress && royaltyAddress !== toAddress
      ? { to: royaltyAddress, bps: royaltyBps ?? 1500 }
      : undefined;
  const artistCut = split ? Math.floor((amount * split.bps) / 10000) : 0;
  const fees = TIP_FEE * (artistCut > 0 ? 2 : 1);

  const insufficient = amount + fees > balance;
  const canSend = amount > 0 && !insufficient && !tip.isPending;

  function send() {
    tip.mutate(
      { to: toAddress, amount, postId, royalty: split },
      {
        onSuccess: () => {
          toast(t("tip.tipped", { amount }), "success");
          refreshBalance();
          onClose();
        },
        onError: (e) => toast(e instanceof Error ? e.message : t("tip.tipFailed"), "error"),
      },
    );
  }

  return (
    <Modal onClose={tip.isPending ? () => {} : onClose} title={t("tip.sendTip")}>
      <p className="text-sm text-ink-muted">
        {t("tip.tipBody", { name: toName || t("tip.thisCreator") })}
      </p>

      {/* Presets */}
      <div className="mt-4 grid grid-cols-4 gap-2">
        {PRESETS.map((v) => (
          <button
            key={v}
            onClick={() => setAmount(v)}
            disabled={tip.isPending}
            className={cn(
              "rounded-xl py-2.5 text-sm font-semibold transition-colors disabled:opacity-50",
              amount === v ? "bg-rouge-600 text-white" : "bg-ink-soft text-white hover:bg-white/10",
            )}
          >
            {v}
          </button>
        ))}
      </div>

      {/* Custom amount */}
      <label className="label mt-4">{t("tip.amount")}</label>
      <input
        type="number"
        min={1}
        inputMode="numeric"
        className="input"
        value={amount || ""}
        onChange={(e) => setAmount(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
        disabled={tip.isPending}
      />

      {artistCut > 0 && (
        <p className="mt-2 text-xs text-ink-muted">
          {t("tip.royaltyNote", {
            artist: artistCut,
            creator: amount - artistCut,
            name: royaltyName || t("tip.theArtist"),
          })}
        </p>
      )}

      <div className="mt-2 flex items-center justify-between text-xs">
        <span className="text-ink-muted">
          {t("tip.balanceFee", { balance: formatCount(balance), fee: fees })}
        </span>
        {insufficient && (
          <Link to="/wallet" onClick={onClose} className="text-rouge-400 underline-offset-2 hover:underline">
            {t("tip.insufficient")} · Add XRGE
          </Link>
        )}
      </div>

      <button className="btn-primary mt-4 w-full py-3" onClick={send} disabled={!canSend}>
        {tip.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <>
            <Coins className="h-4 w-4" /> {t("tip.sendAmount", { amount })}
          </>
        )}
      </button>
    </Modal>
  );
}
