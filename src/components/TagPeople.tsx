import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AtSign, X } from "lucide-react";
import { searchUsers } from "@/lib/directory";

export const STORY_TAG_MAX = 10;

/**
 * "Tag people" for posts and stories (Instagram-style). Search by
 * username, tap to add; each tag shows as a tappable @handle on the story and
 * notifies that person in their Activity.
 */
export default function TagPeople({
  value,
  onChange,
  disabled,
}: {
  value: string[];
  onChange: (handles: string[]) => void;
  disabled?: boolean;
}) {
  const client = useQueryClient();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<string[]>([]);

  useEffect(() => {
    const term = q.trim().replace(/^@/, "").toLowerCase();
    if (!term) {
      setResults([]);
      return;
    }
    let live = true;
    const timer = setTimeout(async () => {
      // People already seen in feeds/profiles (cached), then the directory.
      const cached = client
        .getQueriesData<string | null>({ queryKey: ["username"] })
        .map(([, h]) => (typeof h === "string" ? h.toLowerCase() : ""))
        .filter((h) => h && h.startsWith(term));
      const remote = (await searchUsers(term, 8)).map((u) => u.handle.toLowerCase());
      if (!live) return;
      const merged = [...new Set([...cached, ...remote])].filter((h) => !value.includes(h));
      setResults(merged.slice(0, 6));
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, value, client]);

  const add = (h: string) => {
    if (value.length >= STORY_TAG_MAX || value.includes(h)) return;
    onChange([...value, h]);
    setQ("");
    setResults([]);
  };

  return (
    <div className="mt-3">
      <div className="mb-1.5 flex items-center gap-1.5 text-sm text-white">
        <AtSign className="h-4 w-4 text-rouge-400" /> Tag people
      </div>
      {value.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {value.map((h) => (
            <span
              key={h}
              className="flex items-center gap-1 rounded-full bg-white/10 py-1 pl-2.5 pr-1.5 text-xs font-medium text-white"
            >
              @{h}
              <button
                type="button"
                aria-label={`Remove @${h}`}
                disabled={disabled}
                onClick={() => onChange(value.filter((x) => x !== h))}
                className="rounded-full p-0.5 hover:bg-white/15"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      {value.length < STORY_TAG_MAX && (
        <div className="relative">
          <input
            className="input"
            placeholder="Search usernames"
            value={q}
            disabled={disabled}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              const h = q.trim().replace(/^@/, "").toLowerCase();
              if (e.key === "Enter" && /^[a-z0-9_]{3,20}$/.test(h)) {
                e.preventDefault();
                add(h);
              }
            }}
          />
          {results.length > 0 && (
            <div className="absolute bottom-full left-0 right-0 z-30 mb-1 max-h-60 overflow-y-auto rounded-lg border border-ink-border bg-ink-card shadow-lg">
              {results.map((h) => (
                <button
                  key={h}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    add(h);
                  }}
                  className="block w-full px-3 py-2 text-left text-sm text-white hover:bg-white/5"
                >
                  @{h}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
