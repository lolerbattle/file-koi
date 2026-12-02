"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useStore } from "@/lib/image/sessionStore";
import { colorHex } from "@/lib/annotate/colors";
import {
  addPoint,
  bounds,
  canMove,
  handlePoint,
  handlesFor,
  inflate,
  moved,
  newId,
  rectFromPoints,
  resized,
  snapAngle,
  squareFrom,
  touchesStroke,
  textBoxHeight,
  wrapText,
  LINE_HEIGHT,
  STICKY_SIZE,
  TEXT_FONT,
  type Handle,
} from "@/lib/annotate/geometry";
import { measureText } from "@/lib/annotate/measure";
import { discardNew } from "@/lib/annotate/actions";
import {
  annotateSession,
  beginChange,
  cancelEmptyChange,
  changeAnnotations,
  setAnnotationsLive,
  updateAnnotation,
} from "@/lib/annotate/session";
import { TEXT_TOOLS, type Annotation, type PageInfo, type Point, type TextMarkup } from "@/lib/annotate/types";
import AnnotationShape, { HighlightPaint } from "./AnnotationShape";

/** Once a stylus is used, finger touches stop drawing (so a resting palm leaves no marks). */
let stylusSeen = false;

const DRAW_TOOLS = new Set(["pen", "eraser", "rect", "ellipse", "arrow", "line", "sticky", "text"]);

type Props = {
  index: number;
  info: PageInfo;
  scale: number;
  pageRef: RefObject<HTMLDivElement | null>;
};

type Drag =
  | { type: "move"; id: string; start: Point; original: Annotation; begun: boolean }
  | { type: "resize"; id: string; handle: Handle; original: Annotation; box: ReturnType<typeof bounds> };

export default function AnnotationLayer({ index, info, scale, pageRef }: Props) {
  const s = useStore(annotateSession);
  const list = useMemo(() => s.annotations.filter((a) => a.page === index), [s.annotations, index]);
  const selected = list.find((a) => a.id === s.selectedId) ?? null;
  const editing = list.find((a) => a.id === s.editingId && a.kind === "text") ?? null;
  const drawing = DRAW_TOOLS.has(s.tool);
  // The shape being drawn. Kept in a ref too, so letting go always sees the latest version.
  const [draft, setDraftState] = useState<Annotation | null>(null);
  const draftRef = useRef<Annotation | null>(null);
  const setDraft = (next: Annotation | null) => {
    draftRef.current = next;
    setDraftState(next);
  };
  const [eraserAt, setEraserAt] = useState<Point | null>(null);
  const [penMode, setPenMode] = useState(stylusSeen);
  const touches = useRef(new Set<number>());
  const drag = useRef<Drag | null>(null);
  const start = useRef<Point | null>(null);

  const toPage = useCallback(
    (e: { clientX: number; clientY: number }, clamp = true): Point => {
      const box = pageRef.current!.getBoundingClientRect();
      const x = (e.clientX - box.left) / scale;
      const y = (e.clientY - box.top) / scale;
      if (!clamp) return { x, y };
      return { x: Math.min(info.width, Math.max(0, x)), y: Math.min(info.height, Math.max(0, y)) };
    },
    [pageRef, scale, info.width, info.height],
  );

  // ---------- Clicking empty page in Select mode clears the selection ----------
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element).closest?.("[data-annot-id],[data-annot-handle],[data-annot-editor]")) return;
      const st = annotateSession.get();
      if (st.selectedId) annotateSession.set((x) => ({ ...x, selectedId: null }));
    };
    page.addEventListener("pointerdown", onDown);
    return () => page.removeEventListener("pointerdown", onDown);
  }, [pageRef]);

  // ---------- Drawing tools ----------

  const eraseAt = useCallback(
    (p: Point) => {
      const r = 8 / scale;
      setAnnotationsLive((all) => {
        const next = all.filter((a) => !(a.page === index && a.kind === "ink" && touchesStroke(a.points, a.width, p, r)));
        return next.length === all.length ? all : next;
      });
    },
    [index, scale],
  );

  const onOverlayDown = (e: React.PointerEvent) => {
    if (e.pointerType === "pen" && !stylusSeen) {
      stylusSeen = true;
      setPenMode(true);
    }
    if (e.pointerType === "touch") {
      touches.current.add(e.pointerId);
      // A second finger means pinch/scroll, not drawing.
      if (touches.current.size > 1 || stylusSeen) {
        setDraft(null);
        start.current = null;
        if (s.tool === "eraser") cancelEmptyChange();
        return;
      }
    }
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = toPage(e);
    start.current = p;
    const base = { id: newId(), page: index, created: Date.now() };
    switch (s.tool) {
      case "pen":
        setDraft({ ...base, kind: "ink", color: s.drawColor, points: [p], width: s.penWidth });
        break;
      case "eraser":
        beginChange();
        eraseAt(p);
        break;
      case "rect":
      case "ellipse":
        setDraft({ ...base, kind: s.tool, color: s.drawColor, rect: { x: p.x, y: p.y, w: 0, h: 0 }, width: s.shapeWidth });
        break;
      case "arrow":
      case "line":
        setDraft({ ...base, kind: s.tool, color: s.drawColor, from: p, to: p, width: s.shapeWidth });
        break;
    }
  };

  const onOverlayMove = (e: React.PointerEvent) => {
    if (s.tool === "eraser") setEraserAt(toPage(e, false));
    const from = start.current;
    if (!from) return;
    if (e.pointerType === "touch" && touches.current.size > 1) return;
    const p = toPage(e);
    if (s.tool === "eraser") {
      eraseAt(p);
      return;
    }
    const d = draftRef.current;
    if (!d) return;
    if (d.kind === "ink") setDraft({ ...d, points: addPoint(d.points, p, 1.5 / scale) });
    else if (d.kind === "rect" || d.kind === "ellipse") {
      setDraft({ ...d, rect: rectFromPoints(from, e.shiftKey ? squareFrom(from, p) : p) });
    } else if (d.kind === "line" || d.kind === "arrow") setDraft({ ...d, to: e.shiftKey ? snapAngle(d.from, p) : p });
  };

  const onOverlayUp = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    const from = start.current;
    start.current = null;
    if (!from) return;
    const p = toPage(e);
    const st = annotateSession.get();
    const base = { id: newId(), page: index, created: Date.now() };

    if (st.tool === "eraser") {
      cancelEmptyChange();
      return;
    }
    if (st.tool === "sticky") {
      const at = {
        x: Math.min(info.width - STICKY_SIZE, Math.max(0, p.x - STICKY_SIZE / 2)),
        y: Math.min(info.height - STICKY_SIZE, Math.max(0, p.y - STICKY_SIZE / 2)),
      };
      changeAnnotations((all) => [...all, { ...base, kind: "sticky", color: st.stickyColor, at, note: "" }]);
      annotateSession.set((x) => ({ ...x, tool: "select", selectedId: base.id, showNotes: true, noteFocusId: base.id }));
      return;
    }
    if (st.tool === "text") {
      const w = Math.max(60, Math.min(220, info.width - p.x - 4));
      const x = Math.min(p.x, info.width - w);
      const y = Math.min(Math.max(0, p.y - st.fontSize * 0.7), info.height - st.fontSize * LINE_HEIGHT);
      changeAnnotations((all) => [
        ...all,
        { ...base, kind: "text", color: st.drawColor, x, y, w, text: "", fontSize: st.fontSize },
      ]);
      annotateSession.set((x2) => ({ ...x2, tool: "select", selectedId: base.id, editingId: base.id }));
      return;
    }

    const d = draftRef.current;
    setDraft(null);
    if (!d) return;
    let keep = false;
    if (d.kind === "ink") keep = d.points.length > 0;
    else if (d.kind === "rect" || d.kind === "ellipse") keep = d.rect.w >= 3 && d.rect.h >= 3;
    else if (d.kind === "line" || d.kind === "arrow") keep = Math.hypot(d.to.x - d.from.x, d.to.y - d.from.y) >= 4;
    if (keep) changeAnnotations((all) => [...all, d]);
  };

  const onOverlayCancel = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (start.current && s.tool === "eraser") cancelEmptyChange();
    start.current = null;
    setDraft(null);
  };

  // ---------- Select tool: move and resize ----------

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const p = toPage(e, false);
      if (d.type === "move") {
        const dx = p.x - d.start.x, dy = p.y - d.start.y;
        if (!d.begun) {
          if (Math.hypot(dx, dy) * scale < 3) return;
          d.begun = true;
          beginChange();
        }
        // Keep at least part of it on the page.
        const b = bounds(d.original, measureText);
        const cx = Math.min(info.width - Math.min(b.w, 10) - b.x, Math.max(-b.x - b.w + Math.min(b.w, 10), dx));
        const cy = Math.min(info.height - Math.min(b.h, 10) - b.y, Math.max(-b.y - b.h + Math.min(b.h, 10), dy));
        setAnnotationsLive((all) => all.map((a) => (a.id === d.id ? moved(d.original, cx, cy) : a)));
      } else {
        setAnnotationsLive((all) =>
          all.map((a) => (a.id === d.id ? resized(d.original, d.box, d.handle, toPage(e), e.shiftKey) : a)),
        );
      }
    };
    const onUp = () => {
      const d = drag.current;
      drag.current = null;
      if (d?.type === "resize") cancelEmptyChange();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [toPage, scale, info.width, info.height]);

  const onShapeDown = useCallback(
    (e: React.PointerEvent, a: Annotation) => {
      const st = annotateSession.get();
      const opensNote = a.kind === "sticky" || ((a.kind === "highlight" || a.kind === "underline" || a.kind === "strike") && a.note !== undefined);
      if (st.tool !== "select") {
        // With other tools, clicking a sticky note just opens it.
        if (a.kind === "sticky") {
          e.stopPropagation();
          annotateSession.set((x) => ({ ...x, showNotes: true, noteFocusId: a.id }));
        }
        return;
      }
      if (e.button !== 0 && e.pointerType === "mouse") return;
      e.stopPropagation();
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      annotateSession.set((x) => ({
        ...x,
        selectedId: a.id,
        editingId: x.editingId === a.id ? x.editingId : null,
        ...(opensNote ? { showNotes: true, noteFocusId: a.id } : {}),
      }));
      if (canMove(a)) drag.current = { type: "move", id: a.id, start: toPage(e, false), original: a, begun: false };
    },
    [toPage],
  );

  const onShapeDoubleClick = useCallback((a: Annotation) => {
    if (a.kind === "text") annotateSession.set((x) => ({ ...x, selectedId: a.id, editingId: a.id }));
  }, []);

  const onHandleDown = (e: React.PointerEvent, h: Handle) => {
    if (!selected) return;
    e.stopPropagation();
    e.preventDefault();
    beginChange();
    drag.current = { type: "resize", id: selected.id, handle: h, original: selected, box: bounds(selected, measureText) };
  };

  // ---------- Notes markers on highlights ----------

  const openNote = (e: React.PointerEvent, a: TextMarkup) => {
    e.stopPropagation();
    e.preventDefault();
    annotateSession.set((x) => ({ ...x, selectedId: a.id, showNotes: true, noteFocusId: a.id }));
  };

  // ---------- Render ----------

  const interactive = s.tool === "select";
  const box = selected ? inflate(bounds(selected, measureText), 3 / scale) : null;
  const handleSize = (penMode ? 14 : 9) / scale;
  const showHandles = interactive && selected && !editing;

  return (
    <>
      <HighlightPaint list={list} labels={s.labels} width={info.width} height={info.height} />
      <svg
        className="absolute inset-0 z-[2] h-full w-full overflow-visible"
        viewBox={`0 0 ${info.width} ${info.height}`}
        preserveAspectRatio="none"
        style={{ pointerEvents: "none" }}
      >
        {list.map((a) => (
          <AnnotationShape
            key={a.id}
            a={a}
            labels={s.labels}
            scale={scale}
            interactive={interactive}
            hideText={editing?.id === a.id}
            onPointerDown={onShapeDown}
            onDoubleClick={onShapeDoubleClick}
          />
        ))}

        {/* Little speech bubbles on highlights that have a note. */}
        {list.map((a) =>
          (a.kind === "highlight" || a.kind === "underline" || a.kind === "strike") && a.note !== undefined ? (
            <NoteMarker key={`m-${a.id}`} a={a} scale={scale} onPointerDown={openNote} />
          ) : null,
        )}

        {draft && <AnnotationShape a={draft} labels={s.labels} scale={scale} interactive={false} />}

        {box && (
          <rect
            x={box.x}
            y={box.y}
            width={box.w}
            height={box.h}
            fill="none"
            stroke="#3b4ef5"
            strokeWidth={1.25 / scale}
            strokeDasharray={`${4 / scale} ${3 / scale}`}
            pointerEvents="none"
          />
        )}
        {showHandles &&
          handlesFor(selected).map((h) => {
            const p = handlePoint(h, bounds(selected, measureText), selected);
            return (
              <rect
                key={h}
                data-annot-handle
                x={p.x - handleSize / 2}
                y={p.y - handleSize / 2}
                width={handleSize}
                height={handleSize}
                rx={handleSize / 4}
                fill="white"
                stroke="#3b4ef5"
                strokeWidth={1.5 / scale}
                style={{ pointerEvents: "auto", cursor: handleCursor(h), touchAction: "none" }}
                onPointerDown={(e) => onHandleDown(e, h)}
              />
            );
          })}

        {s.tool === "eraser" && eraserAt && (
          <circle cx={eraserAt.x} cy={eraserAt.y} r={8 / scale} fill="rgba(255,255,255,0.4)" stroke="#71717a" strokeWidth={1 / scale} pointerEvents="none" />
        )}
      </svg>

      {drawing && (
        <div
          className="absolute inset-0 z-[3]"
          style={{
            cursor: s.tool === "eraser" ? "none" : s.tool === "text" ? "text" : "crosshair",
            // With a stylus, fingers scroll; otherwise one finger draws.
            touchAction: penMode ? "pan-x pan-y" : "none",
          }}
          onPointerDown={onOverlayDown}
          onPointerMove={onOverlayMove}
          onPointerUp={onOverlayUp}
          onPointerCancel={onOverlayCancel}
          onPointerLeave={() => setEraserAt(null)}
        />
      )}

      {editing && editing.kind === "text" && <TextEditor a={editing} scale={scale} />}

      {TEXT_TOOLS.has(s.tool) && s.pageHasText[index] === false && (
        <div className="pointer-events-none absolute inset-x-0 top-2 z-[3] flex justify-center px-2">
          <p className="rounded-full bg-zinc-900/85 px-3 py-1.5 text-center text-xs text-white">
            This page is a picture, so there&apos;s no text to select. You can still draw, add notes and shapes.
          </p>
        </div>
      )}
    </>
  );
}

function handleCursor(h: Handle): string {
  if (h === "from" || h === "to") return "move";
  if (h === "n" || h === "s") return "ns-resize";
  if (h === "e" || h === "w") return "ew-resize";
  return h === "nw" || h === "se" ? "nwse-resize" : "nesw-resize";
}

function NoteMarker({
  a,
  scale,
  onPointerDown,
}: {
  a: TextMarkup;
  scale: number;
  onPointerDown: (e: React.PointerEvent, a: TextMarkup) => void;
}) {
  const last = a.rects[a.rects.length - 1];
  const size = 16 / scale;
  const x = last.x + last.w + 2 / scale;
  const y = last.y - size * 0.6;
  return (
    <g
      data-annot-id={a.id}
      role="button"
      aria-label={a.note ? `Note: ${a.note}` : "Empty note"}
      style={{ pointerEvents: "auto", cursor: "pointer" }}
      onPointerDown={(e) => onPointerDown(e, a)}
    >
      <path
        d={`M${x} ${y} h${size} v${size * 0.72} h${-size * 0.55} l${-size * 0.25} ${size * 0.25} v${-size * 0.25} h${-size * 0.2} z`}
        fill="#3b4ef5"
        stroke="white"
        strokeWidth={1 / scale}
        strokeLinejoin="round"
      />
      <path
        d={`M${x + size * 0.22} ${y + size * 0.25} h${size * 0.56} M${x + size * 0.22} ${y + size * 0.47} h${size * 0.36}`}
        stroke="white"
        strokeWidth={1.2 / scale}
        strokeLinecap="round"
      />
      <title>{a.note ? a.note : "Note (empty)"}</title>
    </g>
  );
}

/** Typing into a text box on the page. */
function TextEditor({ a, scale }: { a: Extract<Annotation, { kind: "text" }>; scale: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const lines = wrapText(a.text || " ", a.w, a.fontSize, measureText).length;
  const height = textBoxHeight(lines + (a.text.endsWith("\n") ? 1 : 0), a.fontSize);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [a.id]);

  const finish = () => {
    const current = annotateSession.get().annotations.find((x) => x.id === a.id);
    if (current && current.kind === "text" && !current.text.trim()) discardNew(a.id);
    annotateSession.set((x) => (x.editingId === a.id ? { ...x, editingId: null } : x));
  };

  return (
    <textarea
      ref={ref}
      data-annot-editor
      aria-label="Text box"
      value={a.text}
      placeholder="Type here"
      spellCheck
      onChange={(e) => updateAnnotation(a.id, { text: e.target.value }, `text-${a.id}`)}
      onBlur={finish}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") ref.current?.blur();
      }}
      className="absolute z-[4] resize-none overflow-hidden border-0 bg-white/40 p-0 outline-1 outline-offset-2 outline-accent outline-dashed placeholder:text-zinc-400"
      style={{
        left: a.x * scale,
        top: a.y * scale,
        width: a.w * scale,
        height: height * scale,
        fontFamily: TEXT_FONT,
        fontSize: a.fontSize * scale,
        lineHeight: LINE_HEIGHT,
        color: colorHex("text", a.color, []),
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
      }}
    />
  );
}
