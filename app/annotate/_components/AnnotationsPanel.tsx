"use client";

import { memo, useEffect, useMemo, useRef } from "react";
import { useStore } from "@/lib/image/sessionStore";
import { exportNotes } from "@/lib/annotate/actions";
import { colorHex, colorName } from "@/lib/annotate/colors";
import { bounds } from "@/lib/annotate/geometry";
import { highlightFill, labelFor, shownLabels, usesLabels, type Label } from "@/lib/annotate/labels";
import { measureText } from "@/lib/annotate/measure";
import { describeKind } from "@/lib/annotate/notesExport";
import {
  annotateSession,
  deleteAnnotation,
  updateAnnotation,
  type PanelFilter,
} from "@/lib/annotate/session";
import { isCustomColor, type Annotation, type Rect } from "@/lib/annotate/types";
import { CloseIcon, DownloadIcon, Icon, TrashIcon } from "./icons";
import { viewerBus } from "./layout";

const SHAPES = new Set(["rect", "ellipse", "arrow", "line"]);

const KIND_FILTERS: { value: PanelFilter["kind"]; label: string }[] = [
  { value: "all", label: "All types" },
  { value: "notes", label: "With a note" },
  { value: "highlight", label: "Highlights" },
  { value: "underline", label: "Underlines" },
  { value: "strike", label: "Strikethroughs" },
  { value: "sticky", label: "Sticky notes" },
  { value: "text", label: "Text boxes" },
  { value: "ink", label: "Drawings" },
  { value: "shapes", label: "Shapes" },
];

function matches(a: Annotation, f: PanelFilter): boolean {
  if (f.color === "other" && !(usesLabels(a.kind) && isCustomColor(a.color))) return false;
  if (f.color !== "all" && f.color !== "other" && (!usesLabels(a.kind) || a.color !== f.color)) return false;
  if (f.kind === "all") return true;
  if (f.kind === "notes") return "note" in a && !!a.note?.trim();
  if (f.kind === "shapes") return SHAPES.has(a.kind);
  return a.kind === f.kind;
}

/** Every mark in the file, filterable by colour label and type. Click one to jump to it. */
export default function AnnotationsPanel() {
  const s = useStore(annotateSession);
  const filter = s.panelFilter;
  const setFilter = (f: Partial<PanelFilter>) =>
    annotateSession.set((x) => ({ ...x, panelFilter: { ...x.panelFilter, ...f } }));

  const sorted = useMemo(
    () =>
      s.annotations
        .map((a) => ({ a, box: bounds(a, measureText) }))
        .sort((x, y) => x.a.page - y.a.page || x.box.y - y.box.y || x.box.x - y.box.x),
    [s.annotations],
  );
  const shown = sorted.filter(({ a }) => matches(a, filter));
  const otherCount = s.annotations.filter((a) => usesLabels(a.kind) && isCustomColor(a.color)).length;
  const perLabel = (id: string) => s.annotations.filter((a) => usesLabels(a.kind) && a.color === id).length;
  const labels = shownLabels(s.labels, s.annotations);

  // A note was asked for (marker clicked, new note): make sure the filter doesn't hide it.
  useEffect(() => {
    if (!s.noteFocusId) return;
    const target = s.annotations.find((a) => a.id === s.noteFocusId);
    if (target && !matches(target, filter)) {
      annotateSession.set((x) => ({ ...x, panelFilter: { color: "all", kind: "all" } }));
    }
  }, [s.noteFocusId, s.annotations, filter]);

  return (
    <aside aria-label="Annotations" className="flex h-full w-80 shrink-0 flex-col border-l border-zinc-200 bg-white">
      <div className="flex items-center gap-1 border-b border-zinc-100 px-3 py-2">
        <h2 className="mr-auto text-sm font-semibold text-zinc-900">
          Annotations <span className="font-normal text-zinc-400">({s.annotations.length})</span>
        </h2>
        <button
          type="button"
          onClick={() => exportNotes()}
          disabled={!s.annotations.length}
          title="Download your highlights and notes as a text summary"
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-40"
        >
          <Icon className="size-3.5">{DownloadIcon}</Icon>
          Export notes
        </button>
        <button
          type="button"
          onClick={() => annotateSession.set((x) => ({ ...x, showNotes: false }))}
          aria-label="Close annotations"
          className="rounded-md p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
        >
          <Icon className="size-4">{CloseIcon}</Icon>
        </button>
      </div>

      {/* Legend, which is also the colour filter */}
      <div className="space-y-2 border-b border-zinc-100 px-3 py-2.5">
        <div role="group" aria-label="Show colour" className="flex flex-wrap gap-1">
          <FilterChip active={filter.color === "all"} onClick={() => setFilter({ color: "all" })}>
            All colours
          </FilterChip>
          {labels.map((l) => (
            <FilterChip
              key={l.id}
              active={filter.color === l.id}
              onClick={() => setFilter({ color: filter.color === l.id ? "all" : l.id })}
              title={`Show only “${l.name}”`}
            >
              <span className="size-3 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: highlightFill(l.color) }} />
              <span className="max-w-24 truncate">{l.name}</span>
              <span className="tabular-nums text-zinc-400">{perLabel(l.id)}</span>
            </FilterChip>
          ))}
          {(otherCount > 0 || filter.color === "other") && (
            <FilterChip
              active={filter.color === "other"}
              onClick={() => setFilter({ color: filter.color === "other" ? "all" : "other" })}
              title="Highlights and notes in colours you picked yourself (they don't have a label)"
            >
              <span className="size-3 shrink-0 rounded-full" style={{ background: "conic-gradient(#ef4444, #eab308, #22c55e, #3b82f6, #ec4899, #ef4444)" }} />
              Other colours
              <span className="tabular-nums text-zinc-400">{otherCount}</span>
            </FilterChip>
          )}
        </div>
        <label className="flex items-center gap-2 text-xs text-zinc-500">
          Show
          <select
            value={filter.kind}
            onChange={(e) => setFilter({ kind: e.target.value as PanelFilter["kind"] })}
            className="h-7 rounded-md border border-zinc-200 bg-white px-1.5 text-xs text-zinc-900 focus:border-accent focus:outline-none"
          >
            {KIND_FILTERS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {s.annotations.length === 0 ? (
        <p className="px-4 py-6 text-sm text-zinc-500">
          Nothing here yet. Highlight some text, add a sticky note or draw on the page, and it will be listed here.
        </p>
      ) : shown.length === 0 ? (
        <p className="px-4 py-6 text-sm text-zinc-500">
          No marks match.{" "}
          <button
            type="button"
            onClick={() => setFilter({ color: "all", kind: "all" })}
            className="font-medium text-accent-strong underline-offset-2 hover:underline"
          >
            Show everything
          </button>
        </p>
      ) : (
        <ul className="flex-1 space-y-2 overflow-y-auto p-3" aria-live="polite">
          {shown.map(({ a, box }) => (
            <Item
              key={a.id}
              a={a}
              box={box}
              labels={s.labels}
              selected={s.selectedId === a.id}
              focus={s.noteFocusId === a.id}
            />
          ))}
        </ul>
      )}
    </aside>
  );
}

function FilterChip({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      title={title}
      className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition ${
        active ? "border-zinc-900 bg-zinc-900 text-white [&_.text-zinc-400]:text-zinc-300" : "border-zinc-200 text-zinc-600 hover:border-zinc-300"
      }`}
    >
      {children}
    </button>
  );
}

const Item = memo(function Item({
  a,
  box,
  labels,
  selected,
  focus,
}: {
  a: Annotation;
  box: Rect;
  labels: Label[];
  selected: boolean;
  focus: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const itemRef = useRef<HTMLLIElement>(null);
  const labelObj = labelFor(a, labels);
  const label = labelObj?.name ?? null;
  const note = "note" in a ? a.note : undefined;
  const quote = a.kind === "highlight" || a.kind === "underline" || a.kind === "strike" ? a.text : a.kind === "text" ? a.text : null;
  const isMarkup = a.kind === "highlight" || a.kind === "underline" || a.kind === "strike";

  // Clicking a marker on the page (or making a new note) jumps here and puts the cursor in it.
  useEffect(() => {
    if (!focus) return;
    itemRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    ref.current?.focus({ preventScroll: true });
    annotateSession.set((x) => (x.noteFocusId === a.id ? { ...x, noteFocusId: null } : x));
  }, [focus, a.id]);

  // Grow the note box to fit.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(240, el.scrollHeight)}px`;
  }, [note]);

  const jump = () => {
    annotateSession.set((x) => ({ ...x, selectedId: a.id, tool: "select" }));
    viewerBus.reveal(a.page, box);
  };

  return (
    <li
      ref={itemRef}
      className={`rounded-xl border p-3 transition ${selected ? "border-accent bg-accent-soft/40" : "border-zinc-200 bg-white"}`}
    >
      <div className="flex items-start gap-2">
        <button type="button" onClick={jump} className="min-w-0 flex-1 text-left" title="Show it on the page">
          <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-500">
            <span
              className="inline-block size-2.5 shrink-0 rounded-full ring-1 ring-black/10"
              style={{ background: labelObj ? highlightFill(labelObj.color) : colorHex(a.kind, a.color, labels) }}
            />
            {label && <span className="font-medium text-zinc-700">{label}</span>}
            {label && <span aria-hidden="true">·</span>}
            <span>{describeKind(a)}</span>
            <span aria-hidden="true">·</span>
            <span>Page {a.page + 1}</span>
          </span>
          {quote ? (
            <span className={`mt-1 line-clamp-3 block text-sm text-zinc-700 ${a.kind === "text" ? "" : "italic"}`}>
              {a.kind === "text" ? quote : `“${quote}”`}
            </span>
          ) : !label && a.kind !== "sticky" ? (
            <span className="mt-1 block text-sm text-zinc-500">{colorName(a.color)}</span>
          ) : null}
        </button>
        <button
          type="button"
          onClick={() => deleteAnnotation(a.id)}
          aria-label={`Delete this ${describeKind(a).toLowerCase()}`}
          title="Delete"
          className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-red-600"
        >
          <Icon className="size-4">{TrashIcon}</Icon>
        </button>
      </div>
      {note !== undefined ? (
        <textarea
          ref={ref}
          value={note}
          rows={2}
          placeholder="Write a note…"
          aria-label={`Note on page ${a.page + 1}`}
          onChange={(e) => updateAnnotation(a.id, { note: e.target.value }, `note-${a.id}`)}
          onKeyDown={(e) => e.stopPropagation()}
          className="mt-2 block w-full resize-none rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-accent focus:outline-none"
        />
      ) : isMarkup ? (
        <button
          type="button"
          onClick={() => {
            updateAnnotation(a.id, { note: "" });
            annotateSession.set((x) => ({ ...x, noteFocusId: a.id }));
          }}
          className="mt-1.5 text-xs font-medium text-accent-strong underline-offset-2 hover:underline"
        >
          + Add a note
        </button>
      ) : null}
    </li>
  );
});
