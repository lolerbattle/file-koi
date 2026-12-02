"use client";

import { useEffect, useId, useRef } from "react";
import AnchoredPanel from "./AnchoredPanel";
import { createStore, useStoreField } from "@/lib/image/sessionStore";
import { ALL_TOOLS, OTHER_SHORTCUTS } from "./toolInfo";

/** Whether the shortcuts list is open (the "?" key toggles it too). */
export const helpStore = createStore({ open: false });

export default function HelpPopover() {
  const [open, setOpen] = useStoreField(helpStore, "open");
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  // Don't come back to an open popover after visiting another tool.
  useEffect(() => () => setOpen(false), [setOpen]);

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={id}
        aria-label="Keyboard shortcuts (?)"
        title="Keyboard shortcuts (?)"
        className={`inline-flex size-9 items-center justify-center rounded-lg text-sm font-semibold transition ${
          open ? "bg-accent-soft text-accent-strong" : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
        }`}
      >
        ?
      </button>
      {open && (
        <AnchoredPanel anchor={button} onClose={() => setOpen(false)} label="Keyboard shortcuts" id={id} className="p-4">
          <h2 className="text-sm font-semibold text-zinc-900">Keyboard shortcuts</h2>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
            {ALL_TOOLS.map((t) => (
              <Row key={t.tool} keys={t.key} label={t.label} />
            ))}
          </dl>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 border-t border-zinc-100 pt-3 text-sm">
            {OTHER_SHORTCUTS.map(([keys, label]) => (
              <Row key={keys} keys={keys} label={label} />
            ))}
          </dl>
          <p className="mt-3 text-xs text-zinc-500">
            On a tablet: draw with one finger or a stylus, and pinch or use two fingers to zoom and scroll.
          </p>
        </AnchoredPanel>
      )}
    </div>
  );
}

function Row({ keys, label }: { keys: string; label: string }) {
  return (
    <>
      <dt>
        <kbd className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-sans text-xs whitespace-nowrap text-zinc-700">
          {keys}
        </kbd>
      </dt>
      <dd className="text-zinc-600">{label}</dd>
    </>
  );
}
