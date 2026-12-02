"use client";

import type { ReactNode } from "react";
import { useStore } from "@/lib/image/sessionStore";
import { COLOR_NAMES, swatchHex, DRAW_COLORS } from "@/lib/annotate/colors";
import { usesLabels } from "@/lib/annotate/labels";
import {
  annotateSession,
  deleteAnnotation,
  redo,
  setTool,
  undo,
  updateAnnotation,
  ZOOM_PRESETS,
  type ZoomMode,
} from "@/lib/annotate/session";
import { searchSession } from "@/lib/annotate/searchSession";
import { TEXT_TOOLS, type Annotation, type AnnotationKind, type ColorId, type LabelId, type NamedColor, type Tool } from "@/lib/annotate/types";
import DownloadMenu from "./DownloadMenu";
import HelpPopover from "./HelpPopover";
import ColorMenu from "./ColorMenu";
import LabelBar from "./LabelBar";
import { Icon, NotesIcon, RedoIcon, SearchIcon, SidebarIcon, TOOL_ICONS, TrashIcon, UndoIcon } from "./icons";
import { viewerBus } from "./layout";
import { TOOL_GROUPS } from "./toolInfo";

const PEN_WIDTHS = [1, 2, 3, 5, 8];
const FONT_SIZES = [10, 12, 14, 18, 24, 32];

export function IconButton({
  label,
  onClick,
  disabled,
  pressed,
  children,
  title,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={title ?? label}
      className={`inline-flex size-9 shrink-0 items-center justify-center rounded-lg transition focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-35 ${
        pressed ? "bg-accent-soft text-accent-strong" : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 disabled:hover:bg-transparent"
      }`}
    >
      <Icon>{children}</Icon>
    </button>
  );
}

function Divider() {
  return <span className="mx-1 h-6 w-px shrink-0 bg-zinc-200" aria-hidden="true" />;
}

/** Top row: file, pages, zoom, search, notes, help, download. */
export function FileBar() {
  const s = useStore(annotateSession);
  const search = useStore(searchSession);
  if (!s.doc) return null;
  const pages = s.doc.pages.length;
  const markCount = s.annotations.length;

  return (
    <div className="flex items-center gap-1 overflow-x-auto border-b border-zinc-100 px-2 py-1.5">
      <IconButton
        label={s.showThumbs ? "Hide page thumbnails" : "Show page thumbnails"}
        pressed={s.showThumbs}
        onClick={() => annotateSession.set((x) => ({ ...x, showThumbs: !x.showThumbs }))}
      >
        {SidebarIcon}
      </IconButton>
      <p className="min-w-0 max-w-48 truncate px-1 text-sm font-medium text-zinc-900 sm:max-w-72" title={s.doc.name}>
        {s.doc.name}
      </p>

      <div className="ml-auto flex shrink-0 items-center gap-1">
        {pages > 1 && <PageJump current={s.currentPage} total={pages} />}
        <Divider />
        <ZoomControls zoom={s.zoom} scale={s.scale} />
        <Divider />
        {s.doc.kind === "pdf" && (
          <IconButton
            label="Search (Ctrl+F)"
            pressed={search.open}
            onClick={() => searchSession.set((x) => ({ ...x, open: !x.open }))}
          >
            {SearchIcon}
          </IconButton>
        )}
        <button
          type="button"
          onClick={() => annotateSession.set((x) => ({ ...x, showNotes: !x.showNotes }))}
          aria-pressed={s.showNotes}
          title="List of all your marks and notes"
          className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm transition ${
            s.showNotes ? "bg-accent-soft text-accent-strong" : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
          }`}
        >
          <Icon>{NotesIcon}</Icon>
          <span className="hidden sm:inline">Annotations</span>
          {markCount > 0 && <span className="tabular-nums text-xs">({markCount})</span>}
        </button>
        <HelpPopover />
        <DownloadMenu />
      </div>
    </div>
  );
}

function PageJump({ current, total }: { current: number; total: number }) {
  return (
    <form
      className="flex items-center gap-1.5 text-sm text-zinc-600"
      onSubmit={(e) => {
        e.preventDefault();
        const input = e.currentTarget.elements.namedItem("page") as HTMLInputElement;
        const n = Math.round(Number(input.value));
        if (n >= 1 && n <= total) viewerBus.scrollToPage(n - 1);
        input.blur();
      }}
    >
      <label htmlFor="annotate-page" className="hidden sm:inline">
        Page
      </label>
      <input
        id="annotate-page"
        name="page"
        key={current}
        defaultValue={current + 1}
        inputMode="numeric"
        aria-label={`Page number, ${current + 1} of ${total}`}
        onKeyDown={(e) => e.stopPropagation()}
        onBlur={(e) => (e.currentTarget.value = String(current + 1))}
        className="w-12 rounded-md border border-zinc-200 px-1.5 py-1 text-center tabular-nums text-zinc-900 focus:border-accent focus:outline-none"
      />
      <span className="whitespace-nowrap tabular-nums">of {total}</span>
    </form>
  );
}

function ZoomControls({ zoom, scale }: { zoom: ZoomMode; scale: number }) {
  const setZoom = (z: ZoomMode) => annotateSession.set((x) => ({ ...x, zoom: z }));
  const value = typeof zoom === "number" ? (ZOOM_PRESETS.includes(zoom) ? String(zoom) : "custom") : zoom;
  return (
    <div className="flex items-center gap-0.5">
      <IconButton label="Zoom out (Ctrl+minus)" onClick={() => viewerBus.zoomBy(1 / 1.25)}>
        <path d="M5 12h14" />
      </IconButton>
      <select
        value={value}
        onChange={(e) => {
          const v = e.target.value;
          if (v === "fit-width" || v === "fit-page") setZoom(v);
          else if (v !== "custom") setZoom(Number(v));
        }}
        aria-label="Zoom"
        className="h-8 rounded-md border border-zinc-200 bg-white px-1.5 text-sm tabular-nums text-zinc-900 focus:border-accent focus:outline-none"
      >
        <option value="fit-width">Fit width ({Math.round(scale * 100)}%)</option>
        <option value="fit-page">Fit page</option>
        {value === "custom" && <option value="custom">{Math.round(scale * 100)}%</option>}
        {ZOOM_PRESETS.map((z) => (
          <option key={z} value={String(z)}>
            {Math.round(z * 100)}%
          </option>
        ))}
      </select>
      <IconButton label="Zoom in (Ctrl+plus)" onClick={() => viewerBus.zoomBy(1.25)}>
        <path d="M5 12h14M12 5v14" />
      </IconButton>
    </div>
  );
}

/** Second row: tools, undo/redo, and the options for the current tool or selected mark. */
export function ToolBar() {
  const s = useStore(annotateSession);
  const isImage = s.doc?.kind === "image";
  const selected = s.tool === "select" ? s.annotations.find((a) => a.id === s.selectedId) ?? null : null;

  return (
    <div className="flex flex-wrap items-center gap-y-1 border-b border-zinc-100 px-2 py-1.5">
      <div role="toolbar" aria-label="Annotation tools" className="flex flex-wrap items-center">
        {TOOL_GROUPS.map((group, gi) => (
          <div key={gi} className="flex items-center">
            {gi > 0 && <Divider />}
            {group.map((t) => {
              const noText = TEXT_TOOLS.has(t.tool) && isImage;
              return (
                <IconButton
                  key={t.tool}
                  label={`${t.label} (${t.key})`}
                  title={noText ? `${t.label}: pictures have no text to select. Use the pen, shapes or notes instead.` : `${t.label} (${t.key}) — ${t.hint}`}
                  pressed={s.tool === t.tool}
                  disabled={noText}
                  onClick={() => setTool(t.tool)}
                >
                  {TOOL_ICONS[t.tool]}
                </IconButton>
              );
            })}
          </div>
        ))}
        <Divider />
        <IconButton label="Undo (Ctrl+Z)" onClick={undo} disabled={!s.past.length}>
          {UndoIcon}
        </IconButton>
        <IconButton label="Redo (Ctrl+Shift+Z)" onClick={redo} disabled={!s.future.length}>
          {RedoIcon}
        </IconButton>
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-2 pl-2">
        {selected ? <SelectionOptions a={selected} /> : <ToolOptions tool={s.tool} />}
      </div>
    </div>
  );
}

function Swatches({
  colors,
  value,
  onPick,
}: {
  colors: NamedColor[];
  value: ColorId;
  onPick: (c: ColorId) => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <div role="radiogroup" aria-label="Colour" className="flex items-center gap-1">
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value === c}
            aria-label={COLOR_NAMES[c]}
            title={COLOR_NAMES[c]}
            onClick={() => onPick(c)}
            className={`size-6 rounded-full ring-offset-2 transition focus-visible:outline-2 focus-visible:outline-accent ${
              value === c ? "ring-2 ring-zinc-900" : "ring-1 ring-black/10 hover:scale-110"
            }`}
            style={{ background: swatchHex(c) }}
          />
        ))}
      </div>
      {/* Extra colours, recent ones and "any colour" */}
      <ColorMenu value={value} tone="strong" onPick={onPick} />
    </div>
  );
}

function SizePicker({
  label,
  options,
  value,
  unit,
  onPick,
}: {
  label: string;
  options: number[];
  value: number;
  unit: string;
  onPick: (n: number) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 text-xs text-zinc-500">
      {label}
      <select
        value={value}
        onChange={(e) => onPick(Number(e.target.value))}
        className="h-8 rounded-md border border-zinc-200 bg-white px-1.5 text-sm tabular-nums text-zinc-900 focus:border-accent focus:outline-none"
      >
        {!options.includes(value) && <option value={value}>{Math.round(value * 10) / 10}{unit}</option>}
        {options.map((n) => (
          <option key={n} value={n}>
            {n}
            {unit}
          </option>
        ))}
      </select>
    </label>
  );
}

const set = (patch: Partial<ReturnType<typeof annotateSession.get>>) => annotateSession.set((x) => ({ ...x, ...patch }));

function ToolOptions({ tool }: { tool: Tool }) {
  const s = useStore(annotateSession);
  if (tool === "select") {
    return <p className="hidden text-xs text-zinc-500 md:block">Click a mark to change it. Select text to copy it.</p>;
  }
  if (tool === "eraser") return <p className="text-xs text-zinc-500">Rub over pen strokes to remove them.</p>;
  if (TEXT_TOOLS.has(tool)) {
    return <LabelBar value={s.markupColor} onPick={(id) => set({ markupColor: id })} />;
  }
  if (tool === "sticky") {
    return <LabelBar value={s.stickyColor} onPick={(id) => set({ stickyColor: id })} />;
  }
  return (
    <>
      <Swatches colors={DRAW_COLORS} value={s.drawColor} onPick={(c) => set({ drawColor: c })} />
      {tool === "pen" && <SizePicker label="Thickness" options={PEN_WIDTHS} value={s.penWidth} unit="" onPick={(n) => set({ penWidth: n })} />}
      {(tool === "rect" || tool === "ellipse" || tool === "arrow" || tool === "line") && (
        <SizePicker label="Thickness" options={PEN_WIDTHS} value={s.shapeWidth} unit="" onPick={(n) => set({ shapeWidth: n })} />
      )}
      {tool === "text" && <SizePicker label="Size" options={FONT_SIZES} value={s.fontSize} unit="pt" onPick={(n) => set({ fontSize: n })} />}
    </>
  );
}

const KIND_NAMES: Record<AnnotationKind, string> = {
  highlight: "Highlight",
  underline: "Underline",
  strike: "Strikethrough",
  sticky: "Sticky note",
  text: "Text box",
  ink: "Drawing",
  rect: "Rectangle",
  ellipse: "Circle",
  arrow: "Arrow",
  line: "Line",
};

function SelectionOptions({ a }: { a: Annotation }) {
  const labelled = usesLabels(a.kind);
  const pickLabel = (id: LabelId) => {
    updateAnnotation(a.id, { color: id });
    // Use it for the next one too.
    set(a.kind === "sticky" ? { stickyColor: id } : { markupColor: id });
  };
  const pickColor = (c: ColorId) => {
    // Several quick changes (e.g. dragging in the colour picker) undo as one step.
    updateAnnotation(a.id, { color: c }, `color-${a.id}`);
    set({ drawColor: c });
  };
  return (
    <>
      <span className="text-xs font-medium text-zinc-500">{KIND_NAMES[a.kind]}</span>
      {labelled ? (
        <LabelBar value={a.color} onPick={pickLabel} />
      ) : (
        <Swatches colors={DRAW_COLORS} value={a.color} onPick={pickColor} />
      )}
      {"width" in a && (
        <SizePicker label="Thickness" options={PEN_WIDTHS} value={a.width} unit="" onPick={(n) => updateAnnotation(a.id, { width: n })} />
      )}
      {a.kind === "text" && (
        <>
          <SizePicker label="Size" options={FONT_SIZES} value={a.fontSize} unit="pt" onPick={(n) => updateAnnotation(a.id, { fontSize: n })} />
          <button
            type="button"
            onClick={() => set({ editingId: a.id })}
            className="rounded-lg px-2.5 py-1.5 text-sm text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
          >
            Edit text
          </button>
        </>
      )}
      {(a.kind === "highlight" || a.kind === "underline" || a.kind === "strike") && (
        <button
          type="button"
          onClick={() => {
            if (a.note === undefined) updateAnnotation(a.id, { note: "" });
            set({ showNotes: true, noteFocusId: a.id });
          }}
          className="rounded-lg px-2.5 py-1.5 text-sm text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
        >
          {a.note === undefined ? "Add note" : "Edit note"}
        </button>
      )}
      <IconButton label="Delete (Delete key)" onClick={() => deleteAnnotation(a.id)}>
        {TrashIcon}
      </IconButton>
    </>
  );
}
