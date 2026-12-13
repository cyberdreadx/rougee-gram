import { Compass } from "lucide-react";
import { useExploreVisibility } from "@/hooks/useProfile";
import { useToast } from "@/components/Toast";
import { EXPLORE_HIDDEN_MAX } from "@/lib/envelope";
import { Switch } from "./BlueskySection";

/** Keep your posts out of Explore — all of them, or (from a post's ••• menu)
 *  one at a time. Saved in your profile, so everyone's app respects it. */
export function ExploreSection() {
  const explore = useExploreVisibility();
  const { toast } = useToast();
  return (
    <section className="card overflow-hidden">
      <div className="flex items-center gap-2 border-b border-ink-border px-4 py-3">
        <span className="text-rouge-400">
          <Compass className="h-4 w-4" />
        </span>
        <h2 className="text-sm font-semibold">Explore</h2>
      </div>
      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-medium">Hide my posts from Explore</div>
            <div className="text-xs text-ink-muted">
              Your posts stay on your profile, in your followers' feeds and in Reels — they just won't appear in
              Explore or its search.
            </div>
          </div>
          <Switch
            label="Hide my posts from Explore"
            on={explore.noExplore}
            onChange={async (on) => {
              if (explore.busy || !explore.loaded) return;
              try {
                await explore.setNoExplore(on);
                toast(on ? "Your posts are hidden from Explore" : "Your posts can appear in Explore again", "success");
              } catch (e) {
                toast(e instanceof Error ? e.message : "Couldn't save", "error");
              }
            }}
          />
        </div>
        <p className="text-xs text-ink-muted">
          To hide just one post, use its ••• menu → Hide from Explore (up to {EXPLORE_HIDDEN_MAX}), or turn on
          "Hide from Explore" under Advanced when you create it.
        </p>
      </div>
    </section>
  );
}
