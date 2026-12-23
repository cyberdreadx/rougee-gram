import { useState } from "react";
import { BookmarkX, Check, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { COLLECTION_NAME_MAX, useCollections, useSavedActions } from "@/hooks/useSaved";
import { cn } from "@/lib/utils";
import Modal from "./Modal";
import { useToast } from "./Toast";

/** Choose which collections a saved post is in, or remove it from saved. */
export default function SaveSheet({ postId, onClose }: { postId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const collections = useCollections();
  const { setSaved, setInCollection, createCollection } = useSavedActions();
  const [name, setName] = useState("");

  return (
    <Modal onClose={onClose} title="Save to collection" layer="z-[80]">
      <div className="max-h-[40vh] overflow-y-auto overscroll-contain">
        {collections.map((c) => {
          const on = c.ids.includes(postId);
          return (
            <button
              key={c.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              onClick={() => setInCollection(c.id, postId, !on)}
              className="flex w-full items-center gap-3 rounded-lg px-1 py-3 text-left hover:bg-white/5"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{c.name}</span>
                <span className="text-xs text-ink-muted">{c.ids.length} saved</span>
              </span>
              <span className={cn("flex h-6 w-6 items-center justify-center rounded-full border", on ? "border-rouge-600 bg-rouge-600" : "border-white/30")}>
                {on && <Check className="h-4 w-4 text-white" />}
              </span>
            </button>
          );
        })}
      </div>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          createCollection(name, postId);
          setName("");
        }}
      >
        <input
          className="input min-w-0 flex-1"
          placeholder="New collection"
          aria-label="New collection name"
          maxLength={COLLECTION_NAME_MAX}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="btn-primary px-4" disabled={!name.trim()} aria-label="Create collection">
          <Plus className="h-5 w-5" />
        </button>
      </form>
      <button
        type="button"
        className="mt-3 flex w-full items-center justify-center gap-2 py-3 text-sm font-semibold text-rouge-400"
        onClick={() => {
          setSaved(postId, false);
          toast(t("save.removed"), "success");
          onClose();
        }}
      >
        <BookmarkX className="h-4 w-4" /> {t("save.removeFromSaved")}
      </button>
    </Modal>
  );
}
