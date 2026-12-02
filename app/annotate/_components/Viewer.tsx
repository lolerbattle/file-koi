"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStoreField } from "@/lib/image/sessionStore";
import { annotateSession, MAX_ZOOM, MIN_ZOOM, type ZoomMode } from "@/lib/annotate/session";
import type { PageInfo } from "@/lib/annotate/types";
import { layoutPages, pageAt, PAD, viewerBus } from "./layout";
import PageView from "./PageView";

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

function resolveScale(zoom: ZoomMode, pages: PageInfo[], w: number, h: number): number {
  if (typeof zoom === "number") return zoom;
  if (!w || !h) return 1;
  const widest = Math.max(...pages.map((p) => p.width));
  const fitWidth = (w - 2 * PAD) / widest;
  if (zoom === "fit-width") return clampZoom(fitWidth);
  const tallest = Math.max(...pages.map((p) => p.height));
  return clampZoom(Math.min(fitWidth, (h - 2 * PAD) / tallest));
}

type Anchor = { page: number; ux: number; uy: number; cx: number; cy: number };

export default function Viewer({ pages }: { pages: PageInfo[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useStoreField(annotateSession, "zoom");
  const [currentPage, setCurrentPage] = useStoreField(annotateSession, "currentPage");
  const [, setSessionScale] = useStoreField(annotateSession, "scale");
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [scrollTop, setScrollTop] = useState(0);
  const anchor = useRef<Anchor | null>(null);
  const restored = useRef(false);

  const scale = resolveScale(zoom, pages, size.w, size.h);
  const layout = useMemo(() => layoutPages(pages, scale, size.w), [pages, scale, size.w]);
  const layoutRef = useRef(layout);
  const scaleRef = useRef(scale);
  useEffect(() => {
    layoutRef.current = layout;
    scaleRef.current = scale;
  });

  useEffect(() => {
    setSessionScale(scale);
  }, [scale, setSessionScale]);

  // Track the viewer's size.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // Coming back to a page that was forgotten: return to where the person was.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (restored.current || !el || !size.w) return;
    restored.current = true;
    if (currentPage > 0 && el.scrollTop === 0) el.scrollTop = layout.tops[currentPage] - PAD;
  }, [size.w, layout, currentPage]);

  // After a zoom, keep the same spot under the pointer (or the middle of the view).
  useLayoutEffect(() => {
    const el = scroller.current;
    const a = anchor.current;
    if (!el || !a) return;
    anchor.current = null;
    el.scrollLeft = layout.lefts[a.page] + a.ux * scale - a.cx;
    el.scrollTop = layout.tops[a.page] + a.uy * scale - a.cy;
    setScrollTop(el.scrollTop);
  }, [layout, scale]);

  const zoomTo = useCallback(
    (next: number, at?: { x: number; y: number }) => {
      const el = scroller.current;
      if (!el) return;
      const target = clampZoom(next);
      const s = scaleRef.current;
      if (Math.abs(target - s) < 1e-4) return;
      const box = el.getBoundingClientRect();
      const cx = at ? at.x - box.left : el.clientWidth / 2;
      const cy = at ? at.y - box.top : el.clientHeight / 2;
      const l = layoutRef.current;
      const page = pageAt(l, el.scrollTop + cy);
      anchor.current = {
        page,
        ux: (el.scrollLeft + cx - l.lefts[page]) / s,
        uy: (el.scrollTop + cy - l.tops[page]) / s,
        cx,
        cy,
      };
      setZoom(target);
    },
    [setZoom],
  );

  // Let the toolbar, thumbnails, notes and search move the view.
  useEffect(() => {
    viewerBus.scrollToPage = (index, smooth = true) => {
      const el = scroller.current;
      if (!el) return;
      el.scrollTo({ top: layoutRef.current.tops[index] - PAD / 2, behavior: smooth ? "smooth" : "auto" });
    };
    viewerBus.reveal = (page, rect) => {
      const el = scroller.current;
      if (!el) return;
      const l = layoutRef.current, s = scaleRef.current;
      const top = l.tops[page] + rect.y * s, bottom = top + rect.h * s;
      const left = l.lefts[page] + rect.x * s, right = left + rect.w * s;
      const margin = 80;
      let y = el.scrollTop, x = el.scrollLeft;
      if (top < y + margin || bottom > y + el.clientHeight - margin) y = top - el.clientHeight / 3;
      if (left < x || right > x + el.clientWidth) x = left - margin;
      if (y !== el.scrollTop || x !== el.scrollLeft) el.scrollTo({ top: y, left: x, behavior: "smooth" });
    };
    viewerBus.zoomBy = (factor) => zoomTo(scaleRef.current * factor);
    return () => {
      viewerBus.scrollToPage = () => {};
      viewerBus.reveal = () => {};
      viewerBus.zoomBy = () => {};
    };
  }, [zoomTo]);

  // Ctrl + scroll wheel, and trackpad pinch (which browsers report as Ctrl + wheel).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const factor = Math.min(1.25, Math.max(0.8, Math.exp(-delta * 0.01)));
      zoomTo(scaleRef.current * factor, { x: e.clientX, y: e.clientY });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomTo]);

  // Two fingers on a touch screen: pinch to zoom and drag to scroll (with any tool).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let start: { dist: number; scale: number; mx: number; my: number; left: number; top: number } | null = null;
    const mid = (t: TouchList) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      const m = mid(e.touches);
      start = { dist: dist(e.touches), scale: scaleRef.current, mx: m.x, my: m.y, left: el.scrollLeft, top: el.scrollTop };
    };
    const onMove = (e: TouchEvent) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      const m = mid(e.touches);
      const ratio = dist(e.touches) / start.dist;
      if (Math.abs(ratio - 1) > 0.04) {
        zoomTo(start.scale * ratio, m);
      } else {
        el.scrollLeft = start.left - (m.x - start.mx);
        el.scrollTop = start.top - (m.y - start.my);
      }
    };
    const onEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) start = null;
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onEnd);
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [zoomTo]);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    const page = pageAt(layoutRef.current, el.scrollTop + el.clientHeight * 0.35);
    setCurrentPage(page);
  }, [setCurrentPage]);

  // Only pages near the screen are built, so a 500-page PDF is as quick as a 5-page one.
  const overscan = size.h || 800;
  const first = pageAt(layout, Math.max(0, scrollTop - overscan));
  const last = pageAt(layout, scrollTop + (size.h || 800) + overscan);
  const visible: number[] = [];
  for (let i = first; i <= last; i++) visible.push(i);

  return (
    <div
      ref={scroller}
      onScroll={onScroll}
      data-annotate-scroller
      className="relative h-full overflow-auto bg-zinc-100 [touch-action:pan-x_pan-y]"
    >
      <div className="relative" style={{ width: layout.width, height: layout.height }}>
        {visible.map((i) => (
          <PageView
            key={i}
            index={i}
            info={pages[i]}
            scale={scale}
            top={layout.tops[i]}
            left={layout.lefts[i]}
          />
        ))}
      </div>
    </div>
  );
}
