import type { PDFDocumentProxy } from "pdfjs-dist";
import { getText, textItems } from "./pdfDocument";
import { mergeLines } from "./textSelection";
import type { Rect } from "./types";

/** A match: which page, and which characters of that page's text. */
export type Match = { page: number; start: number; end: number };

type PageText = { text: string; lower: string; itemStarts: number[]; itemLengths: number[] };

const pageTexts = new WeakMap<PDFDocumentProxy, Map<number, Promise<PageText>>>();

/** A page's words as one string, remembering where each piece of text starts. */
export function pageText(pdf: PDFDocumentProxy, index: number): Promise<PageText> {
  let perDoc = pageTexts.get(pdf);
  if (!perDoc) pageTexts.set(pdf, (perDoc = new Map()));
  let p = perDoc.get(index);
  if (!p) {
    p = getText(pdf, index).then((content) => {
      let text = "";
      const itemStarts: number[] = [];
      const itemLengths: number[] = [];
      for (const item of textItems(content)) {
        itemStarts.push(text.length);
        itemLengths.push(item.str.length);
        text += item.str;
        if (item.hasEOL) text += " ";
      }
      return { text, lower: lowerSameLength(text), itemStarts, itemLengths };
    });
    perDoc.set(index, p);
  }
  return p;
}

/** Lower-cases letter by letter, keeping the length the same so positions still line up. */
function lowerSameLength(s: string): string {
  let out = "";
  for (const ch of s) {
    const l = ch.toLowerCase();
    out += l.length === ch.length ? l : ch;
  }
  return out;
}

/**
 * Finds `query` on every page, a few pages at a time so the page stays
 * responsive. Calls `onProgress` as it goes. Stop it with the signal.
 */
export async function searchDocument(
  pdf: PDFDocumentProxy,
  query: string,
  signal: AbortSignal,
  onProgress: (matches: Match[], pagesDone: number) => void,
): Promise<Match[]> {
  const needle = lowerSameLength(query.replace(/\s+/g, " ").trim());
  const matches: Match[] = [];
  if (!needle) return matches;
  for (let i = 0; i < pdf.numPages; i++) {
    if (signal.aborted) return matches;
    const { lower } = await pageText(pdf, i);
    const hay = lower.replace(/\s/g, " ");
    for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) {
      matches.push({ page: i, start: at, end: at + needle.length });
    }
    if (i % 5 === 4 || i === pdf.numPages - 1) {
      onProgress([...matches], i + 1);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return matches;
}

/**
 * Where a match sits on the page, as boxes in page units. Needs the page's
 * text layer to be on screen (`textDivs` from PDF.js, one per text piece).
 */
export function matchRects(
  match: Match,
  page: PageText,
  textDivs: HTMLElement[],
  pageEl: HTMLElement,
  scale: number,
): Rect[] {
  const box = pageEl.getBoundingClientRect();
  const rects: Rect[] = [];
  for (let i = 0; i < page.itemStarts.length; i++) {
    const s = page.itemStarts[i];
    const e = s + page.itemLengths[i];
    if (e <= match.start || s >= match.end) continue;
    const node = textDivs[i]?.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE) continue;
    const len = (node as Text).length;
    const range = document.createRange();
    range.setStart(node, Math.min(len, Math.max(0, match.start - s)));
    range.setEnd(node, Math.min(len, Math.max(0, match.end - s)));
    for (const r of range.getClientRects()) {
      if (r.width < 0.5) continue;
      rects.push({ x: (r.left - box.left) / scale, y: (r.top - box.top) / scale, w: r.width / scale, h: r.height / scale });
    }
  }
  return mergeLines(rects);
}
