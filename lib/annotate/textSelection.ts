import type { Rect } from "./types";

export type SelectedText = { page: number; rects: Rect[]; text: string };

/**
 * Each page element carries `data-page-index` and `data-page-width`; its
 * text layer has `data-text-layer`.
 */
const PAGE_SELECTOR = "[data-page-index]";

/**
 * Turns what the person has selected on the pages into boxes (one per
 * line, in page units) and the selected words, page by page.
 */
export function readSelection(selection: Selection | null): SelectedText[] {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return [];
  const range = selection.getRangeAt(0);
  const out: SelectedText[] = [];
  const pages = document.querySelectorAll<HTMLElement>(PAGE_SELECTOR);
  for (const pageEl of pages) {
    const layer = pageEl.querySelector<HTMLElement>("[data-text-layer]");
    if (!layer || !range.intersectsNode(layer)) continue;
    const box = pageEl.getBoundingClientRect();
    // Screen pixels per page unit, measured from the page itself (`data-page-width` is in page units).
    const scale = box.width / Number(pageEl.dataset.pageWidth || box.width);
    const rects: Rect[] = [];
    let text = "";
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!range.intersectsNode(node)) continue;
      const t = node as Text;
      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : t.length;
      if (end <= start) continue;
      const part = document.createRange();
      part.setStart(t, start);
      part.setEnd(t, end);
      for (const r of part.getClientRects()) {
        if (r.width < 0.5 || r.height < 0.5) continue;
        rects.push({
          x: (r.left - box.left) / scale,
          y: (r.top - box.top) / scale,
          w: r.width / scale,
          h: r.height / scale,
        });
      }
      const piece = t.data.slice(start, end);
      // Separate pieces from different spans with a space unless one is already there.
      text += text && !/\s$/.test(text) && !/^\s/.test(piece) ? " " + piece : piece;
    }
    const lines = mergeLines(rects);
    const clean = text.replace(/\s+/g, " ").trim();
    if (lines.length && clean) out.push({ page: Number(pageEl.dataset.pageIndex), rects: lines, text: clean });
  }
  return out;
}

/** Joins the little boxes of each word into one box per line of text. */
export function mergeLines(rects: Rect[]): Rect[] {
  const sorted = [...rects].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);
  const lines: Rect[] = [];
  for (const r of sorted) {
    const last = lines[lines.length - 1];
    if (last) {
      const overlap = Math.min(last.y + last.h, r.y + r.h) - Math.max(last.y, r.y);
      const sameLine = overlap >= Math.min(last.h, r.h) * 0.5;
      const gap = r.x - (last.x + last.w);
      if (sameLine && gap <= Math.max(last.h, r.h) * 1.5 && r.x + r.w >= last.x - 1) {
        const x0 = Math.min(last.x, r.x), y0 = Math.min(last.y, r.y);
        const x1 = Math.max(last.x + last.w, r.x + r.w), y1 = Math.max(last.y + last.h, r.y + r.h);
        lines[lines.length - 1] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        continue;
      }
    }
    lines.push({ ...r });
  }
  return lines;
}
