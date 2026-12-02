import type { PageInfo, Rect } from "@/lib/annotate/types";

export const PAGE_GAP = 16;
export const PAD = 24;

export type Layout = {
  tops: number[];
  lefts: number[];
  width: number;
  height: number;
};

/** Where each page sits in the scrolling area at `scale`. */
export function layoutPages(pages: PageInfo[], scale: number, viewWidth: number): Layout {
  const widest = Math.max(...pages.map((p) => p.width)) * scale;
  const width = Math.max(viewWidth, widest + 2 * PAD);
  const tops: number[] = [];
  const lefts: number[] = [];
  let y = PAD;
  for (const p of pages) {
    tops.push(y);
    lefts.push((width - p.width * scale) / 2);
    y += p.height * scale + PAGE_GAP;
  }
  return { tops, lefts, width, height: y - PAGE_GAP + PAD };
}

/** The page at height `y` in the scrolling area (the nearest one if between pages). */
export function pageAt(layout: Layout, y: number): number {
  let lo = 0, hi = layout.tops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout.tops[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Things outside the viewer can ask it to do. The viewer fills these in when it's on screen. */
export const viewerBus: {
  scrollToPage: (index: number, smooth?: boolean) => void;
  /** Scroll so this area of a page is in view (only scrolls if it isn't already). */
  reveal: (page: number, rect: Rect) => void;
  zoomBy: (factor: number) => void;
} = {
  scrollToPage: () => {},
  reveal: () => {},
  zoomBy: () => {},
};
