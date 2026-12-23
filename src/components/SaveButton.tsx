import { useSyncExternalStore } from "react";
import { Bookmark } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useIsSaved, useSavedActions } from "@/hooks/useSaved";
import { cn } from "@/lib/utils";
import SaveSheet from "./SaveSheet";
import { useToast } from "./Toast";

let openFor: string | null = null;
const listeners = new Set<() => void>();
function setOpenFor(id: string | null) {
  openFor = id;
  listeners.forEach((l) => l());
}

/**
 * Bookmark button. The first tap saves right away, with a shortcut to put the
 * post in a collection; tapping a saved post opens its collections, where it
 * can also be removed. See useSaved for the id format.
 */
export default function SaveButton({
  postId,
  className,
  iconClassName = "h-6 w-6",
}: {
  postId: string;
  className?: string;
  iconClassName?: string;
}) {
  const { t } = useTranslation();
  const saved = useIsSaved(postId);
  const { setSaved } = useSavedActions();
  const { toast } = useToast();

  return (
    <button
      onClick={() => {
        if (saved) return setOpenFor(postId);
        setSaved(postId, true);
        toast(t("save.saved"), "success", { label: "Add to collection", run: () => setOpenFor(postId) });
      }}
      className={cn("text-white transition-transform hover:text-ink-muted active:scale-90", className)}
      aria-label={saved ? "Saved. Choose a collection or remove" : t("save.save")}
      aria-pressed={saved}
    >
      <Bookmark className={cn(iconClassName, saved && "fill-white text-white")} />
    </button>
  );
}

/** Mounted once (Layout), so the sheet outlives the post it was opened from. */
export function SaveSheetHost() {
  const id = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => openFor,
  );
  return id ? <SaveSheet postId={id} onClose={() => setOpenFor(null)} /> : null;
}
