"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useStoreField } from "@/lib/image/sessionStore";
import { colorName, MORE_SOFT, MORE_STRONG } from "@/lib/annotate/colors";
import { annotateSession, rememberColor } from "@/lib/annotate/session";
import { isCustomColor, type ColorId, type CustomColor } from "@/lib/annotate/types";

const RAINBOW =
  "conic-gradient(from 90deg, #ef4444, #f59e0b, #eab308, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ef4444)";

/**
 * The "more colours" circle next to the usual colours. Opens extra
 * colours (soft highlighter shades or bold ink colours, to suit the tool),
 * recently used colours, and a picker for any colour at all.
 */
export default function ColorMenu({
  value,
  tone,
  onPick,
}: {
  value: ColorId;
  /** "soft" for highlights and sticky notes, "strong" for lines and text. */
  tone: "soft" | "strong";
  /** Called with the new colour. `live` is true while dragging in the colour picker. */
  onPick: (c: CustomColor, live?: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [recent] = useStoreField(annotateSession, "recentColors");
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  /** The last colour from the "any colour" picker, remembered when the menu closes. */
  const picked = useRef<CustomColor | null>(null);
  const id = useId();
  const custom = isCustomColor(value) ? value : null;
  const presets = tone === "soft" ? MORE_SOFT : MORE_STRONG;

  const close = (focusTrigger = false) => {
    if (picked.current) rememberColor(picked.current);
    picked.current = null;
    setOpen(false);
    if (focusTrigger) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const choose = (c: CustomColor) => {
    onPick(c);
    rememberColor(c);
    picked.current = null;
    setOpen(false);
  };

  return (
    <div ref={box} className="relative">
      <button
        ref={trigger}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-controls={id}
        aria-label={custom ? `More colours (now: ${colorName(custom)})` : "More colours"}
        title="More colours"
        className={`relative flex size-7 items-center justify-center rounded-full p-[3px] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
          custom ? "ring-2 ring-zinc-900 ring-offset-2" : "hover:scale-110"
        }`}
        style={{ background: RAINBOW }}
      >
        <span
          className="flex size-full items-center justify-center rounded-full bg-white text-zinc-600"
          style={custom ? { background: custom } : undefined}
        >
          {!custom && (
            <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
              <path d="M6 2.5v7M2.5 6h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          )}
        </span>
      </button>

      {open && (
        <div
          id={id}
          role="dialog"
          aria-label="More colours"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") close(true);
          }}
          className="fixed right-3 left-3 top-40 z-50 rounded-2xl border border-zinc-200 bg-white p-3 shadow-xl sm:absolute sm:left-auto sm:right-0 sm:top-10 sm:w-64"
        >
          <p className="text-xs font-medium text-zinc-500">{tone === "soft" ? "Highlighter colours" : "More colours"}</p>
          <Grid colors={presets} value={value} onChoose={choose} autoFocus />

          {recent.length > 0 && (
            <>
              <p className="mt-3 text-xs font-medium text-zinc-500">Recent</p>
              <Grid colors={recent.map((hex) => ({ hex, name: colorName(hex) }))} value={value} onChoose={choose} />
            </>
          )}

          <label className="mt-3 flex items-center gap-2 border-t border-zinc-100 pt-3 text-sm text-zinc-700">
            <input
              type="color"
              value={custom ?? (tone === "soft" ? "#fde047" : "#dc2626")}
              onChange={(e) => {
                const hex = e.target.value.toLowerCase() as CustomColor;
                if (!isCustomColor(hex)) return;
                picked.current = hex;
                onPick(hex, true);
              }}
              className="size-8 cursor-pointer rounded-md border border-zinc-200 bg-white p-0.5"
            />
            <span>
              Any colour
              <span className="block text-xs text-zinc-500">
                {custom ? custom.toUpperCase() : "Pick exactly the shade you want"}
              </span>
            </span>
          </label>
          {tone === "soft" && (
            <p className="mt-2 text-xs text-zinc-500">Colours you pick here don&apos;t have a label.</p>
          )}
        </div>
      )}
    </div>
  );
}

function Grid({
  colors,
  value,
  onChoose,
  autoFocus,
}: {
  colors: { hex: CustomColor; name: string }[];
  value: ColorId;
  onChoose: (c: CustomColor) => void;
  autoFocus?: boolean;
}) {
  return (
    <div role="group" className="mt-1.5 grid grid-cols-8 gap-1.5">
      {colors.map((c, i) => {
        const selected = value.toLowerCase() === c.hex.toLowerCase();
        return (
          <button
            key={c.hex}
            type="button"
            onClick={() => onChoose(c.hex)}
            aria-label={c.name}
            aria-pressed={selected}
            title={c.name}
            autoFocus={autoFocus && i === 0}
            className={`size-6 rounded-full ring-offset-2 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              selected ? "ring-2 ring-zinc-900" : "ring-1 ring-black/15 hover:scale-110"
            }`}
            style={{ background: c.hex }}
          />
        );
      })}
    </div>
  );
}
