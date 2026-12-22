/**
 * Last-known like / comment counts on this device, so posts show them at once
 * while the live numbers load. Newest posts only; losing them costs nothing.
 */
const KEY = "rougee:saved-counts";
const MAX = 300;

let all: Map<string, unknown> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function load(): Map<string, unknown> {
  if (all) return all;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "[]");
    all = new Map(Array.isArray(saved) ? saved : []);
  } catch {
    all = new Map();
  }
  return all;
}

export const savedCount = <T>(id: string): T | undefined => load().get(id) as T | undefined;

export function saveCount(id: string, value: unknown): void {
  const m = load();
  m.delete(id); // re-insert at the end: the oldest are dropped first
  m.set(id, value);
  while (m.size > MAX) m.delete(m.keys().next().value as string);
  timer ??= setTimeout(() => {
    timer = undefined;
    try {
      localStorage.setItem(KEY, JSON.stringify([...m]));
    } catch {
      /* storage full or unavailable */
    }
  }, 1000);
}
