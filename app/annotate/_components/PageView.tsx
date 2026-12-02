"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/lib/image/sessionStore";
import { getText, hasRealText, loadPdfJs, renderPage, type RenderHandle } from "@/lib/annotate/pdfDocument";
import { matchRects, pageText } from "@/lib/annotate/search";
import { searchSession } from "@/lib/annotate/searchSession";
import { annotateRuntime, annotateSession } from "@/lib/annotate/session";
import type { PageInfo, Rect } from "@/lib/annotate/types";
import AnnotationLayer from "./AnnotationLayer";
import { viewerBus } from "./layout";

/** Biggest page picture we'll draw, in pixels (zoomed-in pages above this are drawn a bit softer). */
const MAX_CANVAS_PIXELS = 16_000_000;

type Props = { index: number; info: PageInfo; scale: number; top: number; left: number };

function PageView({ index, info, scale, top, left }: Props) {
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const drawnOnce = useRef(false);
  // Pictures are already in memory, so they show straight away.
  const [drawn, setDrawn] = useState(() => annotateRuntime.picture !== null);
  const [textDivs, setTextDivs] = useState<HTMLElement[] | null>(null);
  const isPdf = annotateRuntime.pdf !== null;

  // ---------- The page picture ----------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const picture = annotateRuntime.picture;
    if (picture) {
      if (canvas.width !== picture.width) {
        canvas.width = picture.width;
        canvas.height = picture.height;
        canvas.getContext("2d")?.drawImage(picture, 0, 0);
      }
      return;
    }
    const pdf = annotateRuntime.pdf;
    if (!pdf) return;
    const dpr = window.devicePixelRatio || 1;
    let s = scale * dpr;
    const pixels = info.width * s * info.height * s;
    if (pixels > MAX_CANVAS_PIXELS) s *= Math.sqrt(MAX_CANVAS_PIXELS / pixels);
    let handle: RenderHandle | null = null;
    // While zooming, the old picture is stretched; it's redrawn sharp once zooming pauses.
    const timer = setTimeout(
      () => {
        handle = renderPage(pdf, index, canvas, s, 0);
        void handle.done.then((ok) => {
          if (ok) {
            drawnOnce.current = true;
            setDrawn(true);
          }
        });
      },
      drawnOnce.current ? 160 : 0,
    );
    return () => {
      clearTimeout(timer);
      handle?.cancel();
    };
  }, [index, scale, info.width, info.height]);

  // ---------- Selectable text (PDFs) ----------
  useEffect(() => {
    const pdf = annotateRuntime.pdf;
    const container = textRef.current;
    if (!pdf || !container) return;
    let cancelled = false;
    let layer: { cancel: () => void } | null = null;
    container.replaceChildren();
    (async () => {
      try {
        const [pdfjs, page, content] = await Promise.all([loadPdfJs(), pdf.getPage(index + 1), getText(pdf, index)]);
        if (cancelled) return;
        const has = hasRealText(content);
        annotateSession.set((s) =>
          s.pageHasText[index] === has ? s : { ...s, pageHasText: { ...s.pageHasText, [index]: has } },
        );
        const tl = new pdfjs.TextLayer({ textContentSource: content, container, viewport: page.getViewport({ scale: 1 }) });
        layer = tl;
        await tl.render();
        if (!cancelled) setTextDivs(tl.textDivs);
      } catch {
        // Text is a bonus: the page still shows and can be drawn on without it.
      }
    })();
    return () => {
      cancelled = true;
      layer?.cancel();
      setTextDivs(null);
    };
  }, [index]);

  // ---------- Search matches on this page ----------
  const search = useStore(searchSession);
  const [found, setFound] = useState<{ key: string; rects: Rect[][] }>({ key: "", rects: [] });
  const pageMatches = search.open ? search.matches.filter((m) => m.page === index) : [];
  const matchKey = pageMatches.map((m) => `${m.start}-${m.end}`).join(",");
  const activeMatch = search.matches[search.active];
  const activeHere = search.open && activeMatch?.page === index ? pageMatches.indexOf(activeMatch) : -1;

  useEffect(() => {
    const pdf = annotateRuntime.pdf;
    const pageEl = pageRef.current;
    if (!pdf || !pageEl || !textDivs || !matchKey) return;
    let cancelled = false;
    const matches = searchSession.get().matches.filter((m) => m.page === index);
    void pageText(pdf, index).then((text) => {
      if (cancelled) return;
      const s = pageEl.getBoundingClientRect().width / info.width;
      setFound({ key: matchKey, rects: matches.map((m) => matchRects(m, text, textDivs, pageEl, s)) });
    });
    return () => {
      cancelled = true;
    };
  }, [textDivs, matchKey, index, info.width]);

  // Bring the current match into view once its position is known.
  const revealed = useRef(0);
  const rects = useMemo(() => (found.key === matchKey ? found.rects : []), [found, matchKey]);
  useEffect(() => {
    if (activeHere < 0 || revealed.current === search.reveal) return;
    const r = rects[activeHere]?.[0];
    if (!r) return;
    revealed.current = search.reveal;
    viewerBus.reveal(index, r);
  }, [activeHere, rects, search.reveal, index]);

  return (
    <div
      ref={pageRef}
      data-page-index={index}
      data-page-width={info.width}
      className={`fm-annotate-page absolute bg-white shadow-[0_1px_3px_rgba(0,0,0,0.12),0_4px_16px_rgba(0,0,0,0.06)]`}
      style={
        {
          top,
          left,
          width: info.width * scale,
          height: info.height * scale,
          "--total-scale-factor": scale,
          "--scale-round-x": "1px",
          "--scale-round-y": "1px",
        } as React.CSSProperties
      }
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />
      {!drawn && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-zinc-400">
          Page {index + 1}
        </div>
      )}
      {isPdf && <div ref={textRef} data-text-layer className="textLayer" />}
      {rects.length > 0 && (
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox={`0 0 ${info.width} ${info.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {rects.map((list, i) =>
            list.map((r, j) => (
              <rect
                key={`${i}-${j}`}
                x={r.x - 1}
                y={r.y - 1}
                width={r.w + 2}
                height={r.h + 2}
                rx={2}
                fill={i === activeHere ? "rgba(234, 88, 12, 0.45)" : "rgba(250, 204, 21, 0.4)"}
                stroke={i === activeHere ? "rgb(234, 88, 12)" : "none"}
                strokeWidth={1 / scale}
              />
            )),
          )}
        </svg>
      )}
      <AnnotationLayer index={index} info={info} scale={scale} pageRef={pageRef} />
    </div>
  );
}

export default memo(PageView);
