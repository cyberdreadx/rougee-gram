import { useState } from "react";
import { Bookmark, Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  BSKY_SAVE_PREFIX,
  COLLECTION_NAME_MAX,
  useCollections,
  useSavedActions,
  useSavedIds,
} from "@/hooks/useSaved";
import { bskyPostRoute } from "@/lib/bsky";
import type { SharedPost } from "@/lib/internalLinks";
import { NOSTR_ID_PREFIX } from "@/lib/nostrFeed";
import { cn } from "@/lib/utils";
import Modal from "./Modal";
import SharedPostCard from "./SharedPostCard";

const PAGE = 20;

function toShared(id: string): SharedPost {
  if (id.startsWith(NOSTR_ID_PREFIX)) {
    const ev = id.slice(NOSTR_ID_PREFIX.length);
    return { net: "nostr", id: ev, route: `/n/${ev}` };
  }
  if (id.startsWith(BSKY_SAVE_PREFIX)) {
    const uri = id.slice(BSKY_SAVE_PREFIX.length);
    return { net: "bsky", id: uri, route: bskyPostRoute(uri) };
  }
  return { net: "rouge", id, route: `/p/${id}` };
}

/** Your saved posts and reels from every network, all together or by collection. */
export default function SavedTab() {
  const { t } = useTranslation();
  const all = useSavedIds();
  const collections = useCollections();
  const actions = useSavedActions();
  const [picked, setPicked] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [naming, setNaming] = useState<null | "new" | "rename">(null);
  const [name, setName] = useState("");

  const current = collections.find((c) => c.id === picked);
  const ids = current ? current.ids : all;
  const pick = (id: string | null) => {
    setPicked(id);
    setShown(PAGE);
  };
  const chip = (on: boolean) =>
    cn("shrink-0 rounded-full px-4 py-1.5 text-sm font-semibold", on ? "bg-white text-black" : "bg-ink-soft text-white");

  return (
    <div className="px-3 pt-3 sm:px-0">
      <div className="hide-scrollbar flex gap-2 overflow-x-auto pb-3">
        <button className={chip(!current)} onClick={() => pick(null)}>
          All
        </button>
        {collections.map((c) => (
          <button key={c.id} className={cn(chip(c.id === current?.id), "max-w-[12rem] truncate")} onClick={() => pick(c.id)}>
            {c.name}
          </button>
        ))}
        <button
          className={cn(chip(false), "flex items-center gap-1")}
          onClick={() => {
            setName("");
            setNaming("new");
          }}
        >
          <Plus className="h-4 w-4" /> New
        </button>
      </div>

      {current && (
        <div className="flex items-center gap-4 pb-3 text-ink-muted">
          <h3 className="min-w-0 flex-1 truncate font-semibold text-white">{current.name}</h3>
          <button
            aria-label="Rename collection"
            onClick={() => {
              setName(current.name);
              setNaming("rename");
            }}
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            aria-label="Delete collection"
            onClick={() => {
              if (!confirm(`Delete "${current.name}"? The posts in it stay saved.`)) return;
              actions.deleteCollection(current.id);
              pick(null);
            }}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      )}

      {ids.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-6 py-16 text-center text-sm text-ink-muted">
          <Bookmark className="h-8 w-8" />
          {current ? "Nothing here yet. Tap the bookmark on a saved post to add it." : t("profile.savedEmpty")}
        </div>
      ) : (
        <div className="columns-2 gap-2 sm:columns-3" data-testid="saved-grid">
          {ids.slice(0, shown).map((id) => (
            <div key={id} className="mb-2 break-inside-avoid">
              <SharedPostCard post={toShared(id)} className="w-full bg-ink-soft" />
            </div>
          ))}
        </div>
      )}
      {ids.length > shown && (
        <button className="btn-soft my-4 w-full py-2.5" onClick={() => setShown((n) => n + PAGE)}>
          Show more
        </button>
      )}

      {naming && (
        <Modal onClose={() => setNaming(null)} title={naming === "new" ? "New collection" : "Rename collection"}>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              if (naming === "new") pick(actions.createCollection(name));
              else if (current) actions.renameCollection(current.id, name);
              setNaming(null);
            }}
          >
            <input
              autoFocus
              className="input min-w-0 flex-1"
              placeholder="Name"
              aria-label="Collection name"
              maxLength={COLLECTION_NAME_MAX}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className="btn-primary px-5" disabled={!name.trim()}>
              {t("common.save")}
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}
