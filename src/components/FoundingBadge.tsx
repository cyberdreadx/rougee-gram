/** "Founder #12": one of the first people on RouGee. */
export default function FoundingBadge({ n }: { n: number }) {
  return (
    <span
      title={`Founding member number ${n}`}
      className="inline-flex shrink-0 items-center rounded-full border border-rouge-500/50 bg-gradient-to-r from-rouge-600/30 to-fuchsia-600/30 px-2 py-0.5 font-mono text-[11px] font-semibold text-white"
    >
      Founder #{n}
    </span>
  );
}
