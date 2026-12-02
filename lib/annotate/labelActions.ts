/**
 * Adding, renaming, recolouring and deleting colour labels. Marks point to
 * their label by id, so a new colour or name shows up everywhere at once.
 */
import { cleanName, newLabelId, shownLabels, usesLabels, type Label } from "./labels";
import { annotateSession, changeAnnotations } from "./session";
import type { CustomColor, LabelId } from "./types";

function setLabels(update: (labels: Label[]) => Label[]) {
  annotateSession.set((s) => ({ ...s, labels: update(s.labels) }));
}

/** Adds a label at the end and makes it the active one. Returns its id. */
export function addLabel(name: string, color: CustomColor): LabelId {
  const id = newLabelId();
  setLabels((labels) => [...labels, { id, name: cleanName(name), color }]);
  annotateSession.set((s) => ({ ...s, markupColor: id, stickyColor: id }));
  return id;
}

export function renameLabel(id: LabelId, name: string): void {
  const clean = cleanName(name);
  if (!clean) return;
  setLabels((labels) => labels.map((l) => (l.id === id ? { ...l, name: clean } : l)));
}

export function recolorLabel(id: LabelId, color: CustomColor): void {
  setLabels((labels) => labels.map((l) => (l.id === id ? { ...l, color: color.toLowerCase() as CustomColor } : l)));
}

/** How many marks use a label. */
export function labelUseCount(id: LabelId): number {
  return annotateSession.get().annotations.filter((a) => usesLabels(a.kind) && a.color === id).length;
}

/**
 * Deletes a label. Marks using it either move to another label, or are
 * deleted too (that part can be undone). There's always at least one
 * label left.
 */
export function deleteLabel(id: LabelId, marks: { moveTo: LabelId } | "delete"): boolean {
  const s = annotateSession.get();
  const remaining = shownLabels(s.labels, s.annotations).filter((l) => l.id !== id);
  if (!remaining.length) return false;
  const fallback = marks === "delete" ? remaining[0].id : marks.moveTo;

  if (labelUseCount(id) > 0) {
    if (marks === "delete") {
      changeAnnotations((list) => list.filter((a) => !(usesLabels(a.kind) && a.color === id)));
    } else {
      changeAnnotations((list) =>
        list.map((a) => (usesLabels(a.kind) && a.color === id ? { ...a, color: marks.moveTo } : a)),
      );
    }
  }
  annotateSession.set((x) => ({
    ...x,
    // Hidden, not removed: undoing the change above still shows the right name and colour.
    labels: x.labels.map((l) => (l.id === id ? { ...l, hidden: true } : l)),
    markupColor: x.markupColor === id ? fallback : x.markupColor,
    stickyColor: x.stickyColor === id ? fallback : x.stickyColor,
    panelFilter: x.panelFilter.color === id ? { ...x.panelFilter, color: "all" } : x.panelFilter,
    selectedId: x.annotations.some((a) => a.id === x.selectedId) ? x.selectedId : null,
  }));
  return true;
}
