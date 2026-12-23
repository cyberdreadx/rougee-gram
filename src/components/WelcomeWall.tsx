import { cn } from "@/lib/utils";

/**
 * The moving wall of posts behind the front page. Hand-picked from RouGee's own
 * accounts and shipped with the app: the live feed can hold anything, and these
 * show instantly. Swap a picture by replacing its file in assets/welcome.
 */
const PICTURES = Object.values(
  import.meta.glob<string>("../assets/welcome/*.webp", { eager: true, import: "default", query: "?url" }),
);
const COLUMNS = 3;
const columns = Array.from({ length: COLUMNS }, (_, c) => PICTURES.filter((_, i) => i % COLUMNS === c));

export default function WelcomeWall({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none select-none overflow-hidden", className)}>
      <div className="absolute -inset-x-[12%] -inset-y-[15%] flex -rotate-6 gap-3">
        {columns.map((pics, c) => (
          // The list is there twice, so sliding by half of it loops without a seam.
          <div key={c} className={cn("wall-column flex-1", c % 2 && "wall-column-down")} style={{ animationDuration: `${70 + c * 14}s` }}>
            {[...pics, ...pics].map((src, i) => (
              <img key={i} src={src} alt="" draggable={false} className="mb-3 aspect-[4/5] w-full rounded-2xl object-cover" />
            ))}
          </div>
        ))}
      </div>
      <div className="wall-scanlines absolute inset-0" />
    </div>
  );
}
