"use client";

import { useEffect, useRef, useState } from "react";
import { useStoreField } from "@/lib/image/sessionStore";
import { addLabel, deleteLabel, labelUseCount, recolorLabel, renameLabel } from "@/lib/annotate/labelActions";
import {
  cleanName,
  freeColor,
  highlightFill,
  MAX_LABEL_LENGTH,
  nameProblem,
  shownLabels,
  similarLabel,
  type Label,
} from "@/lib/annotate/labels";
import { annotateSession } from "@/lib/annotate/session";
import type { ColorId, CustomColor, LabelId } from "@/lib/annotate/types";
import LabelColorPicker from "./LabelColorPicker";
import Popover from "./Popover";

const RAINBOW =
  "conic-gradient(from 90deg, #ef4444, #f59e0b, #eab308, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ef4444)";

type Open =
  | { type: "color"; id: LabelId }
  | { type: "menu"; id: LabelId }
  | { type: "delete"; id: LabelId }
  | { type: "add" }
  | null;

/**
 * The colour labels (legend) for highlights and sticky notes:
 * - click a name to use that label;
 * - click its colour circle to change the colour (every mark updates);
 * - double-click a name, or use "⋯", to rename; "⋯" also deletes;
 * - "+" adds a label.
 */
export default function LabelBar({ value, onPick }: { value: ColorId; onPick: (id: LabelId) => void }) {
  const [labels] = useStoreField(annotateSession, "labels");
  const [annotations] = useStoreField(annotateSession, "annotations");
  const shown = shownLabels(labels, annotations);
  const [open, setOpen] = useState<Open>(null);
  const [renaming, setRenaming] = useState<LabelId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Short-lived note after a change (e.g. "looks like another label").
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const changeColor = (l: Label, hex: CustomColor) => {
    recolorLabel(l.id, hex);
    const alike = similarLabel(hex, labels, l.id);
    setNotice(alike ? `“${l.name}” now looks a lot like “${alike.name}”. Pick another colour if they're hard to tell apart.` : null);
    setOpen(null);
  };

  return (
    <div className="flex min-w-0 flex-col items-end gap-1">
      <div role="radiogroup" aria-label="Colour label" className="flex flex-wrap items-center justify-end gap-1">
        {shown.map((l) => (
          <Pill
            key={l.id}
            label={l}
            selected={value === l.id}
            renaming={renaming === l.id}
            onlyOne={shown.length === 1}
            open={open && "id" in open && open.id === l.id ? open.type : null}
            setOpen={(t) => setOpen(t ? ({ type: t, id: l.id } as Open) : null)}
            onPick={() => onPick(l.id)}
            onRename={() => setRenaming(l.id)}
            onRenameDone={() => setRenaming(null)}
            onColor={(hex) => changeColor(l, hex)}
            labels={labels}
            shown={shown}
          />
        ))}
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpen(open?.type === "add" ? null : { type: "add" })}
            aria-expanded={open?.type === "add"}
            aria-label="Add label"
            title="Add label"
            className="flex size-7 items-center justify-center rounded-full p-[3px] ring-offset-2 transition hover:ring-2 hover:ring-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            style={{ background: RAINBOW }}
          >
            <span className="flex size-full items-center justify-center rounded-full bg-white text-zinc-700">
              <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
                <path d="M6 2.5v7M2.5 6h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </span>
          </button>
          {open?.type === "add" && (
            <AddLabel
              labels={labels}
              onDone={(id) => {
                setOpen(null);
                if (id) onPick(id);
              }}
            />
          )}
        </div>
      </div>
      {notice && (
        <p role="status" className="max-w-md text-right text-xs text-amber-800">
          {notice}
        </p>
      )}
    </div>
  );
}

function Pill({
  label,
  selected,
  renaming,
  onlyOne,
  open,
  setOpen,
  onPick,
  onRename,
  onRenameDone,
  onColor,
  labels,
  shown,
}: {
  label: Label;
  selected: boolean;
  renaming: boolean;
  onlyOne: boolean;
  open: "color" | "menu" | "delete" | null;
  setOpen: (t: "color" | "menu" | "delete" | null) => void;
  onPick: () => void;
  onRename: () => void;
  onRenameDone: () => void;
  onColor: (hex: CustomColor) => void;
  labels: Label[];
  shown: Label[];
}) {
  const menuButton = useRef<HTMLButtonElement>(null);
  return (
    <div
      className={`relative flex h-8 items-center rounded-full border pl-1 transition ${
        selected ? "border-zinc-900 bg-zinc-50" : "border-zinc-200 hover:border-zinc-300"
      }`}
      onContextMenu={(e) => {
        e.preventDefault();
        setOpen("menu");
        menuButton.current?.focus();
      }}
    >
      {/* The colour circle is its own button: it changes the label's colour. */}
      <button
        type="button"
        onClick={() => setOpen(open === "color" ? null : "color")}
        aria-label={`Change colour of “${label.name}”`}
        aria-expanded={open === "color"}
        title="Change colour"
        className="size-5 shrink-0 cursor-pointer rounded-full ring-1 ring-black/10 ring-offset-2 transition hover:ring-2 hover:ring-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
        style={{ background: highlightFill(label.color) }}
      />

      {renaming ? (
        <RenameField label={label} labels={labels} onDone={onRenameDone} />
      ) : (
        <button
          type="button"
          role="radio"
          aria-checked={selected}
          onClick={onPick}
          onDoubleClick={onRename}
          title={`Use “${label.name}” (double-click to rename)`}
          className={`h-full max-w-32 truncate rounded-full px-1.5 text-xs focus-visible:outline-2 focus-visible:outline-accent ${
            selected ? "font-medium text-zinc-900" : "text-zinc-600"
          }`}
        >
          {label.name}
        </button>
      )}

      <button
        ref={menuButton}
        type="button"
        onClick={() => setOpen(open === "menu" ? null : "menu")}
        aria-label={`More options for “${label.name}”`}
        aria-haspopup="menu"
        aria-expanded={open === "menu"}
        title="More options"
        className="mr-1 flex size-5 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-200 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-accent"
      >
        <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true">
          <circle cx="3.5" cy="8" r="1.3" fill="currentColor" />
          <circle cx="8" cy="8" r="1.3" fill="currentColor" />
          <circle cx="12.5" cy="8" r="1.3" fill="currentColor" />
        </svg>
      </button>

      {open === "color" && (
        <Popover label={`Colour for “${label.name}”`} onClose={() => setOpen(null)} align="right">
          <p className="mb-2 text-xs font-medium text-zinc-500">Colour for “{label.name}”</p>
          <LabelColorPicker value={label.color} labels={labels} exceptId={label.id} mode="apply" onChoose={onColor} />
        </Popover>
      )}

      {open === "menu" && (
        <Popover label={`Options for “${label.name}”`} onClose={() => setOpen(null)} align="right" className="sm:w-48 p-1.5">
          <div role="menu" aria-label={`Options for “${label.name}”`}>
            <MenuItem
              autoFocus
              onClick={() => {
                setOpen(null);
                onRename();
              }}
            >
              Rename
            </MenuItem>
            <MenuItem onClick={() => setOpen("color")}>Change colour</MenuItem>
            <MenuItem
              danger
              disabled={onlyOne}
              title={onlyOne ? "You need at least one label" : undefined}
              onClick={() => {
                if (labelUseCount(label.id) === 0) {
                  deleteLabel(label.id, "delete");
                  setOpen(null);
                } else {
                  setOpen("delete");
                }
              }}
            >
              Delete{onlyOne ? " (you need at least one label)" : ""}
            </MenuItem>
          </div>
        </Popover>
      )}

      {open === "delete" && <DeleteLabel label={label} shown={shown} onDone={() => setOpen(null)} />}
    </div>
  );
}

function MenuItem({
  children,
  onClick,
  danger,
  disabled,
  autoFocus,
  title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      disabled={disabled}
      autoFocus={autoFocus}
      title={title}
      className={`block w-full rounded-lg px-3 py-2 text-left text-sm transition hover:bg-zinc-50 focus-visible:bg-zinc-100 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
        danger ? "text-red-700" : "text-zinc-800"
      }`}
    >
      {children}
    </button>
  );
}

/** Typing a new name straight into the pill. Enter saves, Esc cancels. */
function RenameField({ label, labels, onDone }: { label: Label; labels: Label[]; onDone: () => void }) {
  const [text, setText] = useState(label.name);
  const ref = useRef<HTMLInputElement>(null);
  const problem = nameProblem(text, labels, label.id);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const save = () => {
    if (!problem) renameLabel(label.id, text);
    onDone();
  };

  return (
    <input
      ref={ref}
      value={text}
      maxLength={MAX_LABEL_LENGTH}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          if (!problem) save();
        } else if (e.key === "Escape") {
          e.preventDefault();
          onDone();
        }
      }}
      aria-label={`New name for “${label.name}”`}
      aria-invalid={!!problem}
      title={problem ?? "Enter to save, Esc to cancel"}
      className={`mx-1 h-6 w-28 rounded-md border bg-white px-1.5 text-xs text-zinc-900 focus:outline-none ${
        problem ? "border-red-400" : "border-accent"
      }`}
    />
  );
}

function AddLabel({ labels, onDone }: { labels: Label[]; onDone: (id: LabelId | null) => void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<CustomColor>(() => freeColor(labels));
  const [tried, setTried] = useState(false);
  const problem = nameProblem(name, labels);

  const add = () => {
    setTried(true);
    if (problem) return;
    onDone(addLabel(cleanName(name), color));
  };

  return (
    <Popover label="Add label" onClose={() => onDone(null)} align="right">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <label className="block text-xs font-medium text-zinc-500" htmlFor="annotate-new-label">
          Label name
        </label>
        <input
          id="annotate-new-label"
          value={name}
          autoFocus
          maxLength={MAX_LABEL_LENGTH}
          placeholder="Key quote"
          onChange={(e) => setName(e.target.value)}
          aria-invalid={tried && !!problem}
          aria-describedby={tried && problem ? "annotate-new-label-problem" : undefined}
          className={`mt-1 w-full rounded-lg border px-2.5 py-1.5 text-sm text-zinc-900 focus:outline-none ${
            tried && problem ? "border-red-400" : "border-zinc-200 focus:border-accent"
          }`}
        />
        {tried && problem && (
          <p id="annotate-new-label-problem" className="mt-1 text-xs text-red-700">
            {problem}
          </p>
        )}
        <p className="mt-3 mb-2 text-xs font-medium text-zinc-500">Colour</p>
        <LabelColorPicker value={color} labels={labels} mode="choose" onChoose={setColor} />
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onDone(null)}
            className="rounded-lg px-3 py-1.5 text-sm text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
          >
            Cancel
          </button>
          <button type="submit" className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-strong">
            Add
          </button>
        </div>
      </form>
    </Popover>
  );
}

function DeleteLabel({ label, shown, onDone }: { label: Label; shown: Label[]; onDone: () => void }) {
  const others = shown.filter((l) => l.id !== label.id);
  const count = labelUseCount(label.id);
  const [choice, setChoice] = useState<"move" | "delete">("move");
  const [moveTo, setMoveTo] = useState<LabelId>(others[0]?.id ?? label.id);

  return (
    <Popover label={`Delete “${label.name}”`} onClose={onDone} align="right" className="sm:w-80">
      <h3 className="text-sm font-semibold text-zinc-900">Delete “{label.name}”?</h3>
      <p className="mt-1 text-sm text-zinc-600">
        {count} {count === 1 ? "mark uses" : "marks use"} this label. What should happen to {count === 1 ? "it" : "them"}?
      </p>
      <fieldset className="mt-3 space-y-2 text-sm text-zinc-800">
        <legend className="sr-only">What to do with its marks</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="del" checked={choice === "move"} onChange={() => setChoice("move")} autoFocus />
          Move {count === 1 ? "it" : "them"} to
          <select
            value={moveTo}
            onChange={(e) => {
              setMoveTo(e.target.value as LabelId);
              setChoice("move");
            }}
            aria-label="Label to move them to"
            className="h-7 min-w-0 rounded-md border border-zinc-200 bg-white px-1.5 text-sm focus:border-accent focus:outline-none"
          >
            {others.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="del" checked={choice === "delete"} onChange={() => setChoice("delete")} />
          Delete {count === 1 ? "it" : "them"} too
        </label>
      </fieldset>
      <p className="mt-2 text-xs text-zinc-500">You can undo this with Ctrl+Z.</p>
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-lg px-3 py-1.5 text-sm text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => {
            deleteLabel(label.id, choice === "delete" ? "delete" : { moveTo });
            onDone();
          }}
          className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700"
        >
          Delete label
        </button>
      </div>
    </Popover>
  );
}
