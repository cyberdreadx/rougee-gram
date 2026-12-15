import { useMemo } from "react";
import { Plus } from "lucide-react";
import { useAuth } from "@/store/auth";
import { openStoryStudio } from "@/lib/storyStudioStore";
import { useToast } from "./Toast";

/**
 * "Add to your story" menu row for Nostr / Bluesky posts: opens the story
 * editor. `build` returns the story body (storyBodyFromNostr / storyBodyFromBsky),
 * or null when the post can't be re-shared, in which case the row is hidden.
 */
export default function AddToStoryItem({
  build,
  onClose,
  label,
}: {
  build: () => string | null;
  onClose: () => void;
  label?: string;
}) {
  const { wallet } = useAuth();
  const { toast } = useToast();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const body = useMemo(() => (wallet ? build() : null), [wallet]);
  if (!body) return null;
  return (
    <button
      className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-white/5"
      onClick={() => {
        onClose();
        if (!openStoryStudio(body, label)) toast("Couldn't add to your story", "error");
      }}
    >
      <Plus className="h-4 w-4 text-rouge-400" /> Add to your story
    </button>
  );
}
