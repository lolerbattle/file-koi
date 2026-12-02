/**
 * Annotate's state for as long as the tab is open, outside any page, so
 * switching tools and coming back shows the same file and annotations.
 * (Next.js hides pages instead of unmounting them and runs their clean-up
 * code while hidden, which is what blanked Upscale. Nothing here is ever
 * freed by a page; only "Close file" or opening another file frees it.)
 */
import { createStore, noteHasWork } from "@/lib/image/sessionStore";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { DEFAULT_LABELS, type Label } from "./labels";
import type { Annotation, AnnotationKind, ColorId, CustomColor, DocInfo, LabelId, Tool } from "./types";

/** Which marks the Annotations panel shows. */
export type PanelFilter = { color: LabelId | "other" | "all"; kind: "all" | "notes" | AnnotationKind | "shapes" };

/** Autosave state, shown in the editor footer. */
export type SaveStatus = "off" | "saving" | "saved" | "full" | "unavailable";

export type ZoomMode = "fit-width" | "fit-page" | number;

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;
export const ZOOM_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export type AnnotateState = {
  status: "empty" | "opening" | "ready";
  doc: DocInfo | null;
  annotations: Annotation[];
  past: Annotation[][];
  future: Annotation[][];
  tool: Tool;
  /** Last label picked for text marks / sticky notes, and colour for pen, shapes and text. */
  markupColor: LabelId;
  stickyColor: LabelId;
  drawColor: ColorId;
  penWidth: number;
  shapeWidth: number;
  fontSize: number;
  selectedId: string | null;
  /** The text box being typed in, if any. */
  editingId: string | null;
  /** The note being written in the notes panel, if any. */
  noteFocusId: string | null;
  zoom: ZoomMode;
  /** The zoom actually in use (fit modes resolved), in screen px per page unit. */
  scale: number;
  currentPage: number;
  /** Whether each page has selectable text (undefined = not checked yet). */
  pageHasText: Record<number, boolean>;
  showThumbs: boolean;
  /** Whether the Annotations panel is open. */
  showNotes: boolean;
  panelFilter: PanelFilter;
  /** Colour labels and what they mean (shared by every file on this device). */
  labels: Label[];
  /** Custom colours picked lately, newest first (shared by every file on this device). */
  recentColors: CustomColor[];
  saveStatus: SaveStatus;
  /** Message on the upload screen (a file that couldn't be opened, lost work). */
  notice: string | null;
};

export const INITIAL_STATE: AnnotateState = {
  status: "empty",
  doc: null,
  annotations: [],
  past: [],
  future: [],
  tool: "select",
  markupColor: "yellow",
  stickyColor: "yellow",
  drawColor: "red",
  penWidth: 3,
  shapeWidth: 2,
  fontSize: 14,
  selectedId: null,
  editingId: null,
  noteFocusId: null,
  zoom: "fit-width",
  scale: 1,
  currentPage: 0,
  pageHasText: {},
  showThumbs: true,
  showNotes: false,
  panelFilter: { color: "all", kind: "all" },
  labels: DEFAULT_LABELS,
  recentColors: [],
  saveStatus: "off",
  notice: null,
};

export const annotateSession = createStore<AnnotateState>(INITIAL_STATE);

/** Things that can't go in React state: the open file and the loaded document. */
export const annotateRuntime: {
  file: File | null;
  pdf: PDFDocumentProxy | null;
  /** Pictures: a screen-sized copy (the full-size one is decoded again when saving). */
  picture: ImageBitmap | null;
  /** Bumped whenever a different file is opened, so stale work can be ignored. */
  generation: number;
  /** Identifies this opening of the file in autosave (null = not autosaved). */
  saveId: string | null;
} = { file: null, pdf: null, picture: null, generation: 0, saveId: null };

// ---------- Undo / redo ----------

const HISTORY_LIMIT = 200;
const GROUP_WINDOW_MS = 1000;
let lastGroup: { key: string; at: number } | null = null;

/**
 * Changes the annotations and records an undo step. Changes with the same
 * `group` within a second (e.g. typing a note) become a single step.
 */
export function changeAnnotations(update: (list: Annotation[]) => Annotation[], group?: string): void {
  annotateSession.set((s) => {
    const next = update(s.annotations);
    if (next === s.annotations) return s;
    const now = Date.now();
    const grouped = group && lastGroup && lastGroup.key === group && now - lastGroup.at < GROUP_WINDOW_MS;
    lastGroup = group ? { key: group, at: now } : null;
    return {
      ...s,
      annotations: next,
      past: grouped ? s.past : [...s.past.slice(-HISTORY_LIMIT + 1), s.annotations],
      future: [],
    };
  });
}

/** Saves an undo step now, e.g. when a drag starts. Follow with `setAnnotationsLive`. */
export function beginChange(): void {
  lastGroup = null;
  annotateSession.set((s) => ({ ...s, past: [...s.past.slice(-HISTORY_LIMIT + 1), s.annotations], future: [] }));
}

/** Updates annotations without a new undo step (during a drag). */
export function setAnnotationsLive(update: (list: Annotation[]) => Annotation[]): void {
  annotateSession.set((s) => {
    const next = update(s.annotations);
    return next === s.annotations ? s : { ...s, annotations: next };
  });
}

/** Drops the undo step from `beginChange` if the drag didn't change anything. */
export function cancelEmptyChange(): void {
  annotateSession.set((s) =>
    s.past.length && s.past[s.past.length - 1] === s.annotations ? { ...s, past: s.past.slice(0, -1) } : s,
  );
}

export function undo(): void {
  lastGroup = null;
  annotateSession.set((s) => {
    if (!s.past.length) return s;
    const previous = s.past[s.past.length - 1];
    return {
      ...s,
      annotations: previous,
      past: s.past.slice(0, -1),
      future: [s.annotations, ...s.future],
      selectedId: previous.some((a) => a.id === s.selectedId) ? s.selectedId : null,
      editingId: null,
    };
  });
}

export function redo(): void {
  lastGroup = null;
  annotateSession.set((s) => {
    if (!s.future.length) return s;
    const [next, ...rest] = s.future;
    return {
      ...s,
      annotations: next,
      past: [...s.past, s.annotations],
      future: rest,
      selectedId: next.some((a) => a.id === s.selectedId) ? s.selectedId : null,
      editingId: null,
    };
  });
}

export function updateAnnotation(id: string, patch: Partial<Annotation>, group?: string): void {
  changeAnnotations(
    (list) => list.map((a) => (a.id === id ? ({ ...a, ...patch } as Annotation) : a)),
    group,
  );
}

export function deleteAnnotation(id: string): void {
  changeAnnotations((list) => list.filter((a) => a.id !== id));
  annotateSession.set((s) => ({
    ...s,
    selectedId: s.selectedId === id ? null : s.selectedId,
    editingId: s.editingId === id ? null : s.editingId,
    noteFocusId: s.noteFocusId === id ? null : s.noteFocusId,
  }));
}

export function setTool(tool: Tool): void {
  annotateSession.set((s) => ({ ...s, tool, selectedId: tool === "select" ? s.selectedId : null, editingId: null }));
}

/** Forgets the open file and its annotations. */
export function closeDocument(notice: string | null = null): void {
  annotateRuntime.generation++;
  void annotateRuntime.pdf?.loadingTask.destroy().catch(() => {});
  annotateRuntime.picture?.close();
  annotateRuntime.pdf = null;
  annotateRuntime.picture = null;
  annotateRuntime.file = null;
  annotateRuntime.saveId = null;
  lastGroup = null;
  noteHasWork("annotate", false);
  const keep = annotateSession.get();
  annotateSession.set({
    ...INITIAL_STATE,
    // Keep the person's tool preferences.
    markupColor: keep.markupColor,
    stickyColor: keep.stickyColor,
    drawColor: keep.drawColor,
    penWidth: keep.penWidth,
    shapeWidth: keep.shapeWidth,
    fontSize: keep.fontSize,
    showThumbs: keep.showThumbs,
    labels: keep.labels,
    recentColors: keep.recentColors,
    notice,
  });
}

const RECENT_LIMIT = 8;

/** Remembers a custom colour so it's easy to pick again. */
export function rememberColor(c: CustomColor): void {
  const hex = c.toLowerCase() as CustomColor;
  annotateSession.set((s) =>
    s.recentColors[0] === hex ? s : { ...s, recentColors: [hex, ...s.recentColors.filter((x) => x !== hex)].slice(0, RECENT_LIMIT) },
  );
}
