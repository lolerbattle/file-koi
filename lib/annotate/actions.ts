import { downloadBlob } from "./download";
import { newId } from "./geometry";
import { measureText } from "./measure";
import { buildNotesSummary, countNotes, notesToMarkdown } from "./notesExport";
import { annotateSession, changeAnnotations } from "./session";
import { readSelection } from "./textSelection";
import type { Annotation, TextMarkup, Tool } from "./types";

/**
 * Turns the person's text selection into highlights / underlines /
 * strikethroughs. Returns how many were made.
 */
export function markSelection(tool: Tool): number {
  const s = annotateSession.get();
  const kind: TextMarkup["kind"] =
    tool === "underline" ? "underline" : tool === "strike" ? "strike" : "highlight";
  const picked = readSelection(window.getSelection());
  if (!picked.length) return 0;
  const created = Date.now();
  const made: Annotation[] = picked.map((p) => ({
    id: newId(),
    kind,
    page: p.page,
    color: s.markupColor,
    created,
    rects: p.rects,
    text: p.text,
    ...(tool === "note-highlight" ? { note: "" } : {}),
  }));
  changeAnnotations((list) => [...list, ...made]);
  window.getSelection()?.removeAllRanges();
  if (tool === "note-highlight") {
    annotateSession.set((st) => ({ ...st, showNotes: true, noteFocusId: made[0].id, selectedId: made[0].id }));
  }
  return made.length;
}

/** Removes an annotation that was just made and never used (e.g. an empty text box), with its undo step. */
export function discardNew(id: string): void {
  annotateSession.set((s) => {
    if (!s.annotations.some((a) => a.id === id)) return s;
    const last = s.past[s.past.length - 1];
    const dropStep = last && !last.some((a) => a.id === id);
    return {
      ...s,
      annotations: s.annotations.filter((a) => a.id !== id),
      past: dropStep ? s.past.slice(0, -1) : s.past,
      selectedId: s.selectedId === id ? null : s.selectedId,
      editingId: s.editingId === id ? null : s.editingId,
    };
  });
}

/** Downloads all highlights and notes as a Markdown summary. Returns how many items it had. */
export function exportNotes(): number {
  const s = annotateSession.get();
  if (!s.doc) return 0;
  const summary = buildNotesSummary(s.doc, s.annotations, s.labels, measureText);
  const md = notesToMarkdown(summary);
  const base = s.doc.name.replace(/\.[^.]+$/, "") || "file";
  downloadBlob(new Blob([md], { type: "text/markdown;charset=utf-8" }), `${base}-notes.md`);
  return countNotes(summary);
}
