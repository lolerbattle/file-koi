"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A small pop-up panel under a button. Closes on Esc or a click outside,
 * and puts the keyboard focus back on the button that opened it.
 */
export default function Popover({
  label,
  onClose,
  children,
  className = "",
  align = "left",
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  align?: "left" | "right";
}) {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    opener.current = document.activeElement;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current();
    };
    // Esc closes this panel first (before the editor's own Esc shortcut), wherever focus is.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true });
      closeRef.current();
    };
    window.addEventListener("keydown", onKey, true);
    // Move focus into the panel, unless something in it already took it (autoFocus).
    if (!ref.current?.contains(document.activeElement)) {
      ref.current?.querySelector<HTMLElement>("button, input, select, textarea, [tabindex]")?.focus({ preventScroll: true });
    }
    // Wait a tick so the click that opened it doesn't close it.
    const t = setTimeout(() => document.addEventListener("pointerdown", onDown), 0);
    const back = opener.current;
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown);
      // Focus was inside the panel (now gone): give it back to the button that opened it.
      const active = document.activeElement;
      if (back instanceof HTMLElement && back.isConnected && (!active || active === document.body)) {
        back.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      // Typing in the panel shouldn't trigger the editor's tool shortcuts.
      onKeyDown={(e) => e.stopPropagation()}
      className={`fixed right-3 left-3 top-40 z-50 rounded-2xl border border-zinc-200 bg-white p-3 text-left shadow-xl sm:absolute sm:top-10 sm:w-72 ${
        align === "right" ? "sm:left-auto sm:right-0" : "sm:right-auto sm:left-0"
      } ${className}`}
    >
      {children}
    </div>
  );
}
