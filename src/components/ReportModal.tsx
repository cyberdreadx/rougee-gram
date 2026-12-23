import { useState } from "react";
import { Check, Flag } from "lucide-react";
import Modal from "./Modal";
import { useToast } from "./Toast";
import { useAuth } from "@/store/auth";
import { REPORT_REASONS, sendReport, type ReportReason, type ReportTarget } from "@/lib/moderation";
import { cn } from "@/lib/utils";

/**
 * Report a post, comment or account. Reports go to the RouGee moderation queue,
 * which is reviewed within 24 hours; removed content disappears for everyone.
 * Optionally block the author at the same time.
 */
export default function ReportModal({
  target,
  noun = "post",
  onClose,
  onBlock,
}: {
  target: ReportTarget;
  /** What's being reported, for the copy: "post", "comment", "account". */
  noun?: string;
  onClose: () => void;
  /** When given, offers "Also block this account" after sending. */
  onBlock?: () => void;
}) {
  const { publicKey } = useAuth();
  const { toast } = useToast();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit() {
    if (!reason) return;
    setSending(true);
    try {
      await sendReport(target, reason, note.trim(), publicKey || undefined);
      setSent(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't send the report", "error");
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    return (
      <Modal onClose={onClose} title="Thanks for reporting" layer="z-[80]">
        <div className="flex flex-col items-center px-2 pb-2 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15">
            <Check className="h-6 w-6 text-emerald-400" />
          </div>
          <p className="text-sm text-ink-muted">
            We review reports within 24 hours and remove anything that breaks our Terms of Use.
          </p>
          {onBlock && (
            <button
              className="btn-soft mt-4 w-full py-2.5 text-rouge-400"
              onClick={() => {
                onBlock();
                onClose();
              }}
            >
              Also block this account
            </button>
          )}
          <button className="btn-primary mt-2 w-full py-2.5" onClick={onClose}>
            Done
          </button>
        </div>
      </Modal>
    );
  }

  return (
    // Above the full-screen reel viewer.
    <Modal onClose={onClose} title={`Report ${noun}`} layer="z-[80]">
      <p className="mb-3 text-sm text-ink-muted">Why are you reporting this {noun}?</p>
      <div className="overflow-hidden rounded-2xl bg-white/[0.04]">
        {REPORT_REASONS.map((r) => (
          <button
            key={r.id}
            onClick={() => setReason(r.id)}
            className={cn(
              "flex w-full items-center justify-between border-b border-white/[0.06] px-4 py-3 text-left text-sm last:border-0",
              reason === r.id ? "text-white" : "text-white/85 hover:bg-white/5",
            )}
          >
            {r.label}
            {reason === r.id && <Check className="h-4 w-4 text-rouge-400" />}
          </button>
        ))}
      </div>
      {reason && (
        <textarea
          className="input mt-3 min-h-[72px] w-full resize-none text-sm"
          placeholder="Add details (optional)"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      <button
        className="btn-primary mt-4 flex w-full items-center justify-center gap-2 py-2.5 disabled:opacity-50"
        disabled={!reason || sending}
        onClick={submit}
      >
        <Flag className="h-4 w-4" /> {sending ? "Sending…" : "Submit report"}
      </button>
    </Modal>
  );
}
