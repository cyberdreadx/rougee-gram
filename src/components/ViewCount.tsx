import { Play } from "lucide-react";
import { useViewCount } from "@/hooks/useViews";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

/** "▶ 1.2K" play count for a video/reel; renders nothing until there's a count. */
export default function ViewCount({ postId, className }: { postId: string; className?: string }) {
  const { data } = useViewCount(postId);
  if (!data) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", className)}>
      <Play className="h-3 w-3 fill-current" />
      {formatCount(data)}
    </span>
  );
}
