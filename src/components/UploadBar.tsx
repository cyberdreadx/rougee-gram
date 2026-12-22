import { Check, ImageUp, RotateCcw, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { removePost, retryPost, usePostJobs, type PostJob } from "@/lib/postQueue";
import { cn } from "@/lib/utils";

/**
 * Posts on their way out, on every screen: below the page's header on phones
 * (clear of Back and of the message box), in the corner on wide screens.
 */
export default function UploadBar() {
  const jobs = usePostJobs();
  if (!jobs.length) return null;
  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--top-bar-h)+4rem)] z-40 flex flex-col items-center gap-2 px-3 md:bottom-6 md:left-auto md:right-6 md:top-auto md:w-96 md:px-0"
      data-testid="upload-bar"
    >
      {jobs.map((job) => (
        <Row key={job.id} job={job} />
      ))}
    </div>
  );
}

function Row({ job }: { job: PostJob }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const failed = job.state === "failed";
  const done = job.state === "done";
  const title = failed
    ? t("create.couldNotPost")
    : job.state === "waiting"
      ? t("create.upNext", "Up next")
      : job.text || t("common.posting");
  return (
    <div
      className="glass pointer-events-auto w-full max-w-md animate-fade-in overflow-hidden rounded-2xl"
      style={{ backgroundColor: "rgb(18 14 24 / 0.88)" }}
      role="status"
      data-state={job.state}
    >
      <div className="flex items-center gap-3 px-3 py-2">
        <div className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/10">
          {job.thumb ? (
            <img src={job.thumb} alt="" className="h-full w-full object-cover" />
          ) : (
            <ImageUp className="h-4 w-4 text-white/70" />
          )}
          {done && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/50">
              <Check className="h-5 w-5 text-emerald-300" />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{title}</div>
          {failed && job.text && <div className="line-clamp-2 text-xs text-ink-muted">{job.text}</div>}
        </div>
        {done && job.postId && (
          <button
            className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-sm font-medium"
            onClick={() => {
              navigate(`/p/${job.postId}`);
              removePost(job.id);
            }}
          >
            {t("create.viewPost", "View")}
          </button>
        )}
        {failed && (
          <button
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-rouge-600 px-3 py-1.5 text-sm font-medium"
            onClick={() => retryPost(job.id)}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {t("create.tryAgain", "Try again")}
          </button>
        )}
        {!(job.committed && job.state === "running") && (
          <button
            className="-mr-1 shrink-0 rounded-full p-2 text-white/70"
            aria-label={done ? t("create.dismiss", "Dismiss") : t("create.discardPost", "Discard post")}
            onClick={() => {
              if (done || confirm(t("create.discardConfirm", "Discard this post? It hasn't been posted yet."))) removePost(job.id);
            }}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {!done && !failed && (
        <div
          className="h-1 bg-white/10"
          role="progressbar"
          aria-label={title}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(job.progress * 100)}
        >
          <div
            className={cn(
              "h-full rounded-r-full bg-gradient-to-r from-rouge-500 to-fuchsia-400 transition-[width] duration-300",
              job.state === "running" && "animate-pulse",
            )}
            style={{ width: `${Math.max(4, job.progress * 100)}%` }}
          />
        </div>
      )}
    </div>
  );
}
