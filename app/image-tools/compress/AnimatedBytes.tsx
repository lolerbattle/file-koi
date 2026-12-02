"use client";

import { useLayoutEffect, useRef } from "react";
import { formatBytes } from "@/lib/format";

const DURATION_MS = 450;

/**
 * A file size that counts smoothly to a new value when `animate` is on,
 * and jumps straight there when it's off (e.g. for quick estimates).
 *
 * The text is written straight into the element each frame rather than
 * through React state, so the count-up doesn't re-render the whole list.
 */
export default function AnimatedBytes({ value, animate }: { value: number; animate: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (from === null || !animate || from === value || reduceMotion) {
      shown.current = value;
      el.textContent = formatBytes(value);
      return;
    }

    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, (now - start) / DURATION_MS);
      const eased = 1 - (1 - t) ** 3;
      const current = from + (value - from) * eased;
      shown.current = current;
      el.textContent = formatBytes(Math.round(current));
      if (t < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, animate]);

  // Filled in by the effect above (before the browser paints).
  return <span ref={ref} className="tabular-nums" />;
}
