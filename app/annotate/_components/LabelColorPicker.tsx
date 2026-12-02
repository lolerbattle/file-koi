"use client";

import { useId, useState } from "react";
import { highlightFill, LABEL_PRESETS, similarLabel, type Label } from "@/lib/annotate/labels";
import { isCustomColor, type CustomColor } from "@/lib/annotate/types";

/**
 * Colours for a label: presets that make good highlights, plus any custom
 * colour (picker or hex code). Warns, but allows, a colour that looks a
 * lot like another label's.
 *
 * mode "apply": clicking a preset applies it straight away.
 * mode "choose": clicking only selects (e.g. while adding a label).
 */
export default function LabelColorPicker({
  value,
  labels,
  exceptId,
  mode,
  onChoose,
}: {
  value: CustomColor;
  labels: Label[];
  /** The label being edited (so it isn't compared with itself). */
  exceptId?: string;
  mode: "apply" | "choose";
  onChoose: (hex: CustomColor) => void;
}) {
  const [custom, setCustom] = useState<string>(value);
  const [hexText, setHexText] = useState<string>(value.toUpperCase());
  const id = useId();
  const presetMatch = LABEL_PRESETS.some((p) => p.hex === value.toLowerCase());
  const [showCustom, setShowCustom] = useState(!presetMatch);
  const customValid = isCustomColor(custom);
  const lookalike = (hex: string) => similarLabel(hex, labels, exceptId);
  const current = mode === "choose" ? value : custom;
  const warnFor = mode === "choose" ? lookalike(value) : customValid && showCustom ? lookalike(custom) : null;

  const applyHex = (text: string) => {
    const t = text.trim().startsWith("#") ? text.trim() : `#${text.trim()}`;
    const full = /^#[0-9a-f]{3}$/i.test(t) ? `#${t[1]}${t[1]}${t[2]}${t[2]}${t[3]}${t[3]}` : t;
    if (isCustomColor(full)) {
      setCustom(full.toLowerCase());
      if (mode === "choose") onChoose(full.toLowerCase() as CustomColor);
      return full.toLowerCase() as CustomColor;
    }
    return null;
  };

  return (
    <div>
      <div role="group" aria-label="Highlight colours" className="grid grid-cols-5 gap-2">
        {LABEL_PRESETS.map((p) => {
          const selected = value.toLowerCase() === p.hex;
          const alike = lookalike(p.hex);
          return (
            <button
              key={p.hex}
              type="button"
              onClick={() => onChoose(p.hex)}
              aria-pressed={selected}
              aria-label={`${p.name}${selected ? " (current)" : ""}${alike ? `, looks like ${alike.name}` : ""}`}
              title={alike ? `${p.name} — looks a lot like “${alike.name}”` : p.name}
              className={`relative flex size-9 items-center justify-center rounded-full ring-offset-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 ${
                selected ? "ring-2 ring-zinc-900" : "ring-1 ring-black/10 hover:ring-2 hover:ring-zinc-400"
              }`}
              style={{ background: p.hex }}
            >
              {selected && <Tick />}
              {alike && !selected && (
                <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-white bg-amber-500" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>

      <div className="mt-3 border-t border-zinc-100 pt-3">
        {!showCustom ? (
          <button
            type="button"
            onClick={() => setShowCustom(true)}
            className="text-sm font-medium text-accent-strong underline-offset-2 hover:underline"
          >
            Custom colour…
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <label className="relative shrink-0" title="Pick any colour">
              <span className="sr-only">Pick any colour</span>
              <input
                type="color"
                value={customValid ? custom : "#fde047"}
                onChange={(e) => {
                  setCustom(e.target.value);
                  setHexText(e.target.value.toUpperCase());
                  if (mode === "choose") onChoose(e.target.value.toLowerCase() as CustomColor);
                }}
                className="size-9 cursor-pointer rounded-lg border border-zinc-200 bg-white p-0.5"
              />
              {!presetMatch && value.toLowerCase() === custom.toLowerCase() && (
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <Tick />
                </span>
              )}
            </label>
            <label htmlFor={id} className="sr-only">
              Hex colour code
            </label>
            <input
              id={id}
              value={hexText}
              onChange={(e) => setHexText(e.target.value)}
              onBlur={() => applyHex(hexText)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  const hex = applyHex(hexText);
                  if (hex && mode === "apply") onChoose(hex);
                }
              }}
              maxLength={7}
              spellCheck={false}
              placeholder="#FDE047"
              className="w-24 rounded-md border border-zinc-200 px-2 py-1.5 font-mono text-sm uppercase text-zinc-900 focus:border-accent focus:outline-none"
            />
            {mode === "apply" && (
              <button
                type="button"
                disabled={!customValid}
                onClick={() => onChoose(custom.toLowerCase() as CustomColor)}
                className="ml-auto rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-strong disabled:opacity-40"
              >
                Use
              </button>
            )}
          </div>
        )}
      </div>

      {warnFor && (
        <p role="status" className="mt-2 flex gap-1.5 rounded-lg bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
          <span aria-hidden="true">⚠</span>
          <span>
            This looks a lot like “{warnFor.name}”. You can still use it, but different colours are easier to tell apart.
          </span>
        </p>
      )}
      {isCustomColor(current) && highlightFill(current) !== current.toLowerCase() && (
        <p className="mt-2 text-xs text-zinc-500">Dark colours are shown a little lighter on the page so the words stay readable.</p>
      )}
    </div>
  );
}

function Tick() {
  return (
    <svg viewBox="0 0 16 16" className="size-4 text-zinc-900" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-6.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
