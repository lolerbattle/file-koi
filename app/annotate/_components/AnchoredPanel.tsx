"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

const GAP = 8;
const EDGE = 8;

/**
 * A menu or panel attached to a button, drawn in its own layer on top of
 * the whole page (so toolbars that scroll or clip can't cut it off).
 * It opens below the button, or above when there isn't room, and always
 * stays inside the window. Closes on Esc or a click outside, giving focus
 * back to the button.
 */
export default function AnchoredPanel({
  anchor,
  onClose,
  children,
  label,
  role = "dialog",
  width = 320,
  className = "",
  id,
}: {
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
  label: string;
  role?: "dialog" | "menu" | "status" | "alert";
  width?: number;
  className?: string;
  id?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  const place = () => {
    const a = anchor.current?.getBoundingClientRect();
    const p = panel.current;
    if (!a || !p) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(width, vw - 2 * EDGE);
    const h = p.scrollHeight;
    const below = vh - a.bottom - GAP - EDGE;
    const above = a.top - GAP - EDGE;
    let top: number;
    let maxHeight: number;
    if (h <= below || below >= above) {
      top = a.bottom + GAP;
      maxHeight = Math.max(120, below);
    } else {
      maxHeight = above;
      top = a.top - GAP - Math.min(h, above);
    }
    // Line up with the button's right edge, but stay inside the window.
    const left = Math.min(Math.max(EDGE, a.right - w), vw - w - EDGE);
    const next = { top: Math.max(EDGE, top), left, width: w, maxHeight };
    setPos((prev) =>
      prev && prev.top === next.top && prev.left === next.left && prev.width === next.width && prev.maxHeight === next.maxHeight
        ? prev
        : next,
    );
  };
  const placeRef = useRef(place);

  // Position it after every render (its size can change), and keep it there when the window moves.
  useLayoutEffect(() => {
    placeRef.current = place;
    place();
  });

  useEffect(() => {
    const onResize = () => placeRef.current();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    const ro = new ResizeObserver(onResize);
    if (panel.current) ro.observe(panel.current);

    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t)) return;
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Before the editor's own Esc shortcut.
      e.preventDefault();
      e.stopImmediatePropagation();
      anchor.current?.focus({ preventScroll: true });
      closeRef.current();
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
      ro.disconnect();
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [anchor]);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={panel}
      id={id}
      role={role}
      aria-label={label}
      // Typing inside shouldn't trigger the editor's tool shortcuts.
      onKeyDown={(e) => e.stopPropagation()}
      className={`fixed z-[60] overflow-y-auto rounded-2xl border border-zinc-200 bg-white shadow-xl ${className}`}
      style={
        pos
          ? { top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }
          : // Not placed yet (only for a moment): invisible but still focusable.
            { top: 0, left: 0, width, opacity: 0, pointerEvents: "none" }
      }
    >
      {children}
    </div>,
    document.body,
  );
}
