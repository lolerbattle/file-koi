"use client";

import { memo, useEffect, useRef, useState } from "react";
import { useStoreField } from "@/lib/image/sessionStore";
import { renderPage } from "@/lib/annotate/pdfDocument";
import { annotateRuntime, annotateSession } from "@/lib/annotate/session";
import type { PageInfo } from "@/lib/annotate/types";
import { viewerBus } from "./layout";

const THUMB_W = 104;
const LABEL_H = 22;
const GAP = 12;

export default function Thumbnails({ pages }: { pages: PageInfo[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [current] = useStoreField(annotateSession, "currentPage");
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);

  const tops: number[] = [];
  let y = GAP;
  for (const p of pages) {
    tops.push(y);
    y += (p.height / p.width) * THUMB_W + LABEL_H + GAP;
  }
  const total = y;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the current page's thumbnail in view while scrolling the document.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const top = tops[current] ?? 0;
    const h = (pages[current].height / pages[current].width) * THUMB_W + LABEL_H;
    if (top < el.scrollTop || top + h > el.scrollTop + el.clientHeight) {
      el.scrollTop = top - el.clientHeight / 2 + h / 2;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the page changes
  }, [current]);

  const visible: number[] = [];
  for (let i = 0; i < pages.length; i++) {
    const h = (pages[i].height / pages[i].width) * THUMB_W + LABEL_H;
    if (tops[i] + h >= scrollTop - 300 && tops[i] <= scrollTop + height + 300) visible.push(i);
  }

  return (
    <nav
      ref={ref}
      aria-label="Pages"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      className="h-full w-36 shrink-0 overflow-y-auto border-r border-zinc-200 bg-zinc-50"
    >
      <div className="relative" style={{ height: total }}>
        {visible.map((i) => (
          <Thumb key={i} index={i} info={pages[i]} top={tops[i]} active={i === current} />
        ))}
      </div>
    </nav>
  );
}

const Thumb = memo(function Thumb({ index, info, top, active }: { index: number; info: PageInfo; top: number; active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const h = (info.height / info.width) * THUMB_W;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const picture = annotateRuntime.picture;
    const dpr = window.devicePixelRatio || 1;
    if (picture) {
      canvas.width = Math.round(THUMB_W * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
      return;
    }
    const pdf = annotateRuntime.pdf;
    if (!pdf) return;
    const handle = renderPage(pdf, index, canvas, (THUMB_W * dpr) / info.width, 10);
    return () => handle.cancel();
  }, [index, info.width, h]);

  return (
    <button
      type="button"
      onClick={() => viewerBus.scrollToPage(index)}
      aria-label={`Go to page ${index + 1}`}
      aria-current={active ? "page" : undefined}
      className="absolute left-1/2 flex -translate-x-1/2 flex-col items-center gap-1 rounded-md p-0.5 focus-visible:outline-2 focus-visible:outline-accent"
      style={{ top, width: THUMB_W + 8 }}
    >
      <canvas
        ref={canvasRef}
        className={`block bg-white ring-1 ${active ? "ring-2 ring-accent" : "ring-zinc-200"}`}
        style={{ width: THUMB_W, height: h }}
      />
      <span className={`text-xs tabular-nums ${active ? "font-semibold text-accent-strong" : "text-zinc-500"}`}>
        {index + 1}
      </span>
    </button>
  );
});
