import { useEffect, useRef, useState, type ReactNode } from "react";

const STEP = 20;

/**
 * Draws a long list a bit at a time: 20 rows, then 20 more whenever the end
 * comes near. `reach` is a row that must be drawn (one you just sent).
 */
export function ShowOnScroll<T>({ items, render, reach = -1 }: { items: T[]; render: (item: T) => ReactNode; reach?: number }) {
  const [shown, setShown] = useState(STEP);
  const end = useRef<HTMLDivElement>(null);
  const count = Math.max(shown, reach + 1);
  const more = items.length > count;
  useEffect(() => {
    if (!more || !end.current) return;
    // Made again after each step, so it fires again if the end is still near.
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setShown(count + STEP), {
      root: end.current.closest(".overflow-y-auto"),
      rootMargin: "400px",
    });
    io.observe(end.current);
    return () => io.disconnect();
  }, [more, count]);
  return (
    <>
      {items.slice(0, count).map(render)}
      {more && <div ref={end} className="h-px" aria-hidden />}
    </>
  );
}
