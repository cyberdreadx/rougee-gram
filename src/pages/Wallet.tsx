import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Check,
  Coins,
  Copy,
  Loader2,
  QrCode as QrIcon,
  RefreshCw,
  Send,
  Share2,
} from "lucide-react";
import Modal from "@/components/Modal";
import { QrCode } from "@/components/ProfileQr";
import { useToast } from "@/components/Toast";
import { useAuth } from "@/store/auth";
import { useMyProfile } from "@/hooks/useProfile";
import { displayName } from "@/lib/profile";
import { shortAddress, resolveAddress } from "@/lib/format";
import { shareLink, haptic } from "@/lib/native";
import { reverseUsername } from "@/lib/username";
import * as write from "@/lib/write";
import { loadHistory, resolveRecipient, TRANSFER_FEE, type Recipient, type WalletTx } from "@/lib/wallet";
import { cn } from "@/lib/utils";

const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 4 });

function timeAgo(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString();
}

export default function Wallet() {
  const { address, publicKey, balance, refreshBalance } = useAuth();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [sheet, setSheet] = useState<"receive" | "send" | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const history = useQuery({
    queryKey: ["walletHistory", publicKey],
    enabled: !!publicKey,
    staleTime: 30_000,
    queryFn: () => loadHistory(publicKey, address),
  });

  // The balance in auth state can be stale (it's loaded at unlock); fetch it fresh.
  useEffect(() => {
    void refreshBalance();
  }, [refreshBalance]);

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([refreshBalance(), client.invalidateQueries({ queryKey: ["walletHistory", publicKey] })]);
    setRefreshing(false);
  };

  return (
    <div className="pb-24">
      <header className="flex items-center gap-2 px-3 pb-1 pt-2 md:pt-6">
        <button
          className="btn-ghost h-9 w-9 p-0"
          aria-label="Back"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/settings"))}
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="large-title">Wallet</h1>
      </header>

      <div className="space-y-5 p-4">
        <section
          className="relative overflow-hidden rounded-3xl p-5"
          style={{
            background:
              "radial-gradient(120% 90% at 0% 0%, rgba(168,85,247,.55), transparent 60%), radial-gradient(120% 90% at 100% 100%, rgba(236,72,153,.45), transparent 60%), #0b0b10",
          }}
        >
          <div className="flex items-center justify-between text-xs font-medium uppercase tracking-[0.25em] text-white/70">
            <span className="flex items-center gap-1.5">
              <Coins className="h-3.5 w-3.5" /> XRGE balance
            </span>
            <button className="btn-ghost h-8 w-8 p-0" onClick={refresh} aria-label="Refresh">
              <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
            </button>
          </div>
          <div className="mt-3 text-[2.6rem] font-bold leading-none tracking-tight">
            {fmt(balance)} <span className="text-lg font-semibold text-white/70">XRGE</span>
          </div>
          <button
            className="mt-3 flex items-center gap-1.5 font-mono text-xs text-white/70"
            onClick={async () => {
              await navigator.clipboard.writeText(address).catch(() => {});
              haptic();
            }}
            title="Copy address"
          >
            {shortAddress(address, 12, 6)} <Copy className="h-3 w-3" />
          </button>
          <div className="mt-5 grid grid-cols-2 gap-2">
            <button className="btn flex items-center justify-center gap-2 bg-white/15 py-3 text-white backdrop-blur hover:bg-white/25" onClick={() => setSheet("receive")}>
              <QrIcon className="h-4 w-4" /> Receive
            </button>
            <button className="btn flex items-center justify-center gap-2 bg-white py-3 text-black hover:bg-white/90" onClick={() => setSheet("send")}>
              <Send className="h-4 w-4" /> Send
            </button>
          </div>
        </section>

        {balance === 0 && (
          <p className="rounded-2xl bg-ink-soft px-4 py-3 text-sm text-ink-muted">
            Your wallet is empty. Tap <b className="text-white">Receive</b> and send XRGE here from Qwalla or any
            RougeChain wallet, or ask a friend to tip you.
          </p>
        )}

        <section>
          <h2 className="mb-2 px-1 text-sm font-semibold text-ink-muted">History</h2>
          {history.isLoading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-ink-muted" />
            </div>
          ) : history.isError ? (
            <p className="px-1 text-sm text-ink-muted">Couldn't load history. Tap refresh to try again.</p>
          ) : !history.data?.length ? (
            <p className="px-1 text-sm text-ink-muted">No transfers yet. Tips you send and receive show up here.</p>
          ) : (
            <ul className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl bg-ink-soft">
              {history.data.map((tx) => (
                <TxRow key={tx.id} tx={tx} />
              ))}
            </ul>
          )}
        </section>
      </div>

      {sheet === "receive" && <ReceiveSheet onClose={() => setSheet(null)} />}
      {sheet === "send" && (
        <SendSheet
          onClose={() => setSheet(null)}
          onSent={() => {
            setSheet(null);
            setTimeout(refresh, 1500);
          }}
        />
      )}
    </div>
  );
}

function TxRow({ tx }: { tx: WalletTx }) {
  // Incoming transfers carry the sender's public key: show their @username or address.
  const who = useQuery({
    queryKey: ["txParty", tx.counterparty],
    staleTime: Infinity,
    queryFn: async () => {
      if (!tx.counterpartyIsKey) return { label: shortAddress(tx.counterparty), link: undefined as string | undefined };
      const [name, addr] = await Promise.all([
        reverseUsername(tx.counterparty),
        resolveAddress(tx.counterparty).catch(() => ""),
      ]);
      return { label: name ? `@${name}` : shortAddress(addr || tx.counterparty), link: addr ? `/u/${addr}` : undefined };
    },
  });
  const incoming = tx.dir === "in";
  const label = who.data?.label ?? shortAddress(tx.counterparty);
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
          incoming ? "bg-emerald-500/15 text-emerald-400" : "bg-white/10 text-white",
        )}
      >
        {incoming ? <ArrowDownLeft className="h-4 w-4" /> : <ArrowUpRight className="h-4 w-4" />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm">
          {incoming ? "From " : tx.dir === "self" ? "To yourself" : "To "}
          {tx.dir !== "self" &&
            (who.data?.link ? (
              <Link className="font-medium text-white" to={who.data.link}>
                {label}
              </Link>
            ) : (
              <span className="font-medium text-white">{label}</span>
            ))}
        </div>
        <div className="text-xs text-ink-muted">{timeAgo(tx.time)}</div>
      </div>
      <div className={cn("text-right text-sm font-semibold", incoming ? "text-emerald-400" : "text-white")}>
        {incoming ? "+" : "−"}
        {fmt(tx.amount)}
        {!incoming && <div className="text-[11px] font-normal text-ink-muted">fee {fmt(tx.fee)}</div>}
      </div>
    </li>
  );
}

function ReceiveSheet({ onClose }: { onClose: () => void }) {
  const { address } = useAuth();
  const me = useMyProfile();
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const name = me ? displayName(me) : undefined;
  return (
    <Modal onClose={onClose} title="Receive XRGE">
      <div className="flex flex-col items-center gap-4 pb-2">
        <div
          className="flex w-full flex-col items-center gap-3 rounded-3xl p-5"
          style={{
            background:
              "radial-gradient(120% 80% at 0% 0%, rgba(168,85,247,.45), transparent 60%), radial-gradient(120% 80% at 100% 100%, rgba(34,211,238,.35), transparent 60%), #0b0b10",
          }}
        >
          <QrCode value={address} seed={address} name={name} size={232} />
          <div className="break-all text-center font-mono text-xs text-white/80">{address}</div>
        </div>
        <p className="text-center text-xs text-ink-muted">
          Scan with Qwalla or any RougeChain wallet. Only send XRGE on RougeChain to this address.
        </p>
        <div className="flex w-full gap-2">
          <button
            className="btn-soft flex-1 py-3"
            onClick={async () => {
              await navigator.clipboard.writeText(address).catch(() => {});
              setCopied(true);
              toast("Address copied", "success");
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />} Copy
          </button>
          <button
            className="btn-soft flex-1 py-3"
            onClick={async () => {
              if (!(await shareLink(address, "My RougeChain address", `Send XRGE to my RouGee wallet: ${address}`))) {
                await navigator.clipboard.writeText(address).catch(() => {});
                toast("Address copied", "success");
              }
            }}
          >
            <Share2 className="h-4 w-4" /> Share
          </button>
        </div>
      </div>
    </Modal>
  );
}

function SendSheet({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const { wallet, publicKey, isExtensionWallet, address, balance } = useAuth();
  const { toast } = useToast();
  const [to, setTo] = useState("");
  const [amountStr, setAmountStr] = useState("");
  const [recipient, setRecipient] = useState<Recipient | null>(null);
  const [step, setStep] = useState<"form" | "review" | "sending">("form");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const amount = Number(amountStr);
  const total = amount + TRANSFER_FEE;
  const amountOk = amountStr !== "" && Number.isFinite(amount) && amount > 0;
  const enough = total <= balance;

  const review = async () => {
    setError("");
    setChecking(true);
    const r = await resolveRecipient(to).catch(() => null);
    setChecking(false);
    if (!r) return setError("Couldn't find that @username or address.");
    if (r.address === address) return setError("That's your own wallet.");
    setRecipient(r);
    setStep("review");
  };

  const send = async () => {
    if (!recipient) return;
    setStep("sending");
    try {
      const res = await write.tip({ wallet, publicKey, isExtensionWallet }, recipient.address, amount);
      if (!res.success) throw new Error(res.error || "Transfer failed");
      haptic();
      toast(`Sent ${fmt(amount)} XRGE`, "success");
      onSent();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStep("review");
    }
  };

  return (
    <Modal onClose={step === "sending" ? () => {} : onClose} title="Send XRGE">
      {step === "form" ? (
        <div className="space-y-3">
          <label className="block">
            <span className="text-xs text-ink-muted">To</span>
            <input
              className="input mt-1 w-full"
              placeholder="@username or rouge1… address"
              value={to}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <label className="block">
            <span className="text-xs text-ink-muted">Amount</span>
            <div className="relative mt-1">
              <input
                className="input w-full pr-16"
                inputMode="decimal"
                placeholder="0"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value.replace(/[^0-9.]/g, ""))}
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-ink-muted">XRGE</span>
            </div>
          </label>
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>
              Balance {fmt(balance)} · network fee {TRANSFER_FEE}
            </span>
            <button
              className="text-accent-400"
              onClick={() => setAmountStr(String(Math.max(0, balance - TRANSFER_FEE)))}
              disabled={balance <= TRANSFER_FEE}
            >
              Max
            </button>
          </div>
          {amountOk && !enough && <p className="text-xs text-rouge-400">Not enough XRGE for this amount plus the fee.</p>}
          {error && <p className="text-xs text-rouge-400">{error}</p>}
          <button className="btn-primary w-full py-3" disabled={!to.trim() || !amountOk || !enough || checking} onClick={review}>
            {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : "Review"}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl bg-ink-soft p-4 text-sm">
            <Row k="To" v={recipient?.label ?? shortAddress(recipient?.address ?? "", 12, 6)} />
            {recipient?.label && <Row k="Address" v={shortAddress(recipient.address, 12, 6)} mono />}
            <Row k="Amount" v={`${fmt(amount)} XRGE`} />
            <Row k="Network fee" v={`${TRANSFER_FEE} XRGE`} />
            <div className="my-2 border-t border-white/10" />
            <Row k="Total" v={`${fmt(total)} XRGE`} bold />
          </div>
          <p className="text-xs text-ink-muted">Transfers on RougeChain are final and can't be reversed.</p>
          {error && <p className="text-xs text-rouge-400">{error}</p>}
          <div className="flex gap-2">
            <button className="btn-soft flex-1 py-3" disabled={step === "sending"} onClick={() => setStep("form")}>
              Back
            </button>
            <button className="btn-primary flex-1 py-3" disabled={step === "sending"} onClick={send}>
              {step === "sending" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Row({ k, v, mono, bold }: { k: string; v: string; mono?: boolean; bold?: boolean }) {
  return (
    <div className="flex items-center justify-between py-1">
      <span className="text-ink-muted">{k}</span>
      <span className={cn(mono && "font-mono text-xs", bold && "font-semibold")}>{v}</span>
    </div>
  );
}
