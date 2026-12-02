"use client";

import {
  useEffect,
  useEffectEvent,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from "react";
import type { EditState } from "@/lib/image/crop/editState";
import {
  applyTransform,
  baseSize,
  fromPoints,
  moveBy,
  pointOnPicture,
  resize,
  towards,
  MIN_SIZE,
  type Handle,
  type Rect,
} from "@/lib/image/crop/geometry";

export type CropEditorHandle = { zoomIn: () => void; zoomOut: () => void; fit: () => void };

type Props = {
  ref?: Ref<CropEditorHandle>;
  /** Light copy of the picture for drawing. */
  preview: ImageBitmap;
  /** Full-size picture dimensions (crop maths happens in full-size pixels). */
  width: number;
  height: number;
  state: EditState;
  aspect: number | null;
  /** Called while dragging (commit=false) and when a change is finished (commit=true). */
  onChange: (next: EditState, how: { commit: boolean; group?: string }) => void;
  onApply: () => void;
  onCancelCrop: () => void;
  onZoomChange?: (percent: number) => void;
};

type View = { s: number; x: number; y: number; quarter: number };
type Point = { x: number; y: number };
type Gesture =
  | { kind: "resize"; handle: Handle; start: Rect }
  | { kind: "move"; start: Rect; from: Point }
  | { kind: "draw"; origin: Point; moved: boolean }
  | { kind: "pan"; from: Point; start: View }
  | { kind: "pinch"; dist: number; mid: Point; start: View };

const CURSORS: Record<Handle | "move" | "draw", string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
  move: "move",
  draw: "crosshair",
};

function fitView(size: { w: number; h: number }, bw: number, bh: number, quarter: number): View {
  const margin = size.w < 500 ? 16 : 32;
  const s = Math.max(0.0001, Math.min((size.w - 2 * margin) / bw, (size.h - 2 * margin) / bh));
  return { s, x: (size.w - bw * s) / 2, y: (size.h - bh * s) / 2, quarter };
}

/** Most we zoom in: 800% (8 screen pixels per picture pixel). */
const MAX_ZOOM = 8;
/** Each zoom button press / +/− key. */
const BUTTON_STEP = 1.25;

const maxZoom = (fitted: View) => Math.max(MAX_ZOOM, fitted.s);

/**
 * The zoom rules, applied to every zoom and pan:
 * - never smaller than "fit", never bigger than 800%;
 * - on an axis where the picture is bigger than the canvas, it always
 *   covers it (no grey gap); where it's smaller, it stays centred.
 * Returns null when that's just the fitted view.
 */
function clampView(v: View, fitted: View, size: { w: number; h: number }, bw: number, bh: number): View | null {
  const s = Math.min(maxZoom(fitted), Math.max(fitted.s, v.s));
  if (s <= fitted.s * 1.001) return null;
  const dw = bw * s;
  const dh = bh * s;
  const x = dw <= size.w ? (size.w - dw) / 2 : Math.min(0, Math.max(size.w - dw, v.x));
  const y = dh <= size.h ? (size.h - dh) / 2 : Math.min(0, Math.max(size.h - dh, v.y));
  return { s, x, y, quarter: v.quarter };
}

/** Pans just enough that the crop box is fully on screen (when it can be). */
function keepInView(v: View, r: Rect, size: { w: number; h: number }): View {
  let { x, y } = v;
  const sx = x + r.x * v.s;
  const ex = sx + r.w * v.s;
  const sy = y + r.y * v.s;
  const ey = sy + r.h * v.s;
  if (r.w * v.s <= size.w) {
    if (sx < 0) x -= sx;
    else if (ex > size.w) x -= ex - size.w;
  }
  if (r.h * v.s <= size.h) {
    if (sy < 0) y -= sy;
    else if (ey > size.h) y -= ey - size.h;
  }
  return { ...v, x, y };
}

/**
 * The crop canvas: picture, dimmed surroundings, crop box with handles,
 * thirds grid and live size while adjusting. Mouse, touch and keyboard.
 */
export default function CropEditor({
  ref,
  preview,
  width,
  height,
  state,
  aspect,
  onChange,
  onApply,
  onCancelCrop,
  onZoomChange,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const helpId = useId();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [customView, setCustomView] = useState<View | null>(null);
  const [adjusting, setAdjusting] = useState(false);

  const t = state.transform;
  const { bw, bh } = baseSize(width, height, t);
  const ready = size.w > 0 && size.h > 0;
  const fitted = ready ? fitView(size, bw, bh, t.quarter) : { s: 1, x: 0, y: 0, quarter: t.quarter };
  // A zoom made before a quarter turn no longer makes sense: go back to fit.
  // Re-clamped on every render, so resizing the window can't leave gaps either.
  const view =
    customView && customView.quarter === t.quarter
      ? (clampView(customView, fitted, size, bw, bh) ?? fitted)
      : fitted;

  const live = useRef({ state, view, fitted, bw, bh, aspect, size });
  useLayoutEffect(() => {
    live.current = { state, view, fitted, bw, bh, aspect, size };
  });

  const gesture = useRef<Gesture | null>(null);
  const startState = useRef<EditState | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const spaceDown = useRef(false);
  const checker = useRef<CanvasPattern | null>(null);

  // ---------- Size ----------
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({ w: Math.round(entry.contentRect.width), h: Math.round(entry.contentRect.height) }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // ---------- Zoom ----------
  /**
   * Zooms by `factor` keeping the screen point (cx, cy) still, then pans
   * just enough to keep the crop box in view, then applies the limits.
   */
  function zoomAround(factor: number, cx: number, cy: number) {
    const { view, fitted, size, bw, bh, state } = live.current;
    const s = Math.min(maxZoom(fitted), Math.max(fitted.s, view.s * factor));
    const zoomed = {
      s,
      x: cx - (cx - view.x) * (s / view.s),
      y: cy - (cy - view.y) * (s / view.s),
      quarter: view.quarter,
    };
    setCustomView(clampView(keepInView(zoomed, state.rect, size), fitted, size, bw, bh));
  }

  /** Buttons and keys zoom around the middle of the crop box. */
  function zoomStep(factor: number) {
    const { view, state } = live.current;
    const r = state.rect;
    zoomAround(factor, view.x + (r.x + r.w / 2) * view.s, view.y + (r.y + r.h / 2) * view.s);
  }

  useImperativeHandle(ref, () => ({
    zoomIn: () => zoomStep(BUTTON_STEP),
    zoomOut: () => zoomStep(1 / BUTTON_STEP),
    fit: () => setCustomView(null),
  }));

  const reportZoom = useEffectEvent((s: number) => onZoomChange?.(Math.round(s * 100)));
  useEffect(() => {
    if (ready) reportZoom(view.s);
  }, [ready, view.s]);

  const onWheel = useEffectEvent((e: WheelEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const p = { x: e.clientX - r.left, y: e.clientY - r.top };
    const { view, fitted, bw, bh, state } = live.current;
    // Trackpad pinches arrive as wheel events with Ctrl held.
    const pinchOrCtrl = e.ctrlKey || e.metaKey;
    const b = { x: (p.x - view.x) / view.s, y: (p.y - view.y) / view.s };
    const overPicture = pointOnPicture(b.x, b.y, bw, bh, state.transform.angle);
    const atFit = view.s <= fitted.s * 1.001;
    // Otherwise let the page scroll as normal (e.g. to reach the options below),
    // including scrolling down over the picture when it can't zoom out further.
    if (!pinchOrCtrl && (!overPicture || (atFit && e.deltaY > 0))) return;
    e.preventDefault();
    const lines = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const raw = Math.exp(-e.deltaY * lines * (e.ctrlKey ? 0.01 : 0.002));
    // Small, smooth steps: never more than 25% per wheel tick.
    zoomAround(Math.min(1.25, Math.max(0.8, raw)), p.x, p.y);
  });
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => onWheel(e);
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, []);

  // Hold Space to pan with the mouse (like most photo editors).
  useEffect(() => {
    const down = (e: globalThis.KeyboardEvent) => {
      if (e.code === "Space" && document.activeElement === canvasRef.current) {
        spaceDown.current = true;
        e.preventDefault();
      }
    };
    const up = (e: globalThis.KeyboardEvent) => {
      if (e.code === "Space") spaceDown.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  // ---------- Drawing ----------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !ready) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(size.w * dpr) || canvas.height !== Math.round(size.h * dpr)) {
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    if (!checker.current) {
      const tile = document.createElement("canvas");
      tile.width = tile.height = 16;
      const tc = tile.getContext("2d")!;
      tc.fillStyle = "#ffffff";
      tc.fillRect(0, 0, 16, 16);
      tc.fillStyle = "#e4e4e7";
      tc.fillRect(0, 0, 8, 8);
      tc.fillRect(8, 8, 8, 8);
      checker.current = ctx.createPattern(tile, "repeat");
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#f4f4f5";
    ctx.fillRect(0, 0, size.w, size.h);

    // Picture (with checks behind it, for see-through pictures).
    ctx.save();
    ctx.translate(view.x, view.y);
    ctx.scale(view.s, view.s);
    applyTransform(ctx, t, width, height);
    const pictureTransform = ctx.getTransform();
    // Outline the (turned, tilted) picture, then fill it with screen-sized checks.
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = checker.current ?? "#fff";
    ctx.fill();
    ctx.setTransform(pictureTransform);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(preview, 0, 0, width, height);
    ctx.restore();

    // Dim everything outside the crop box.
    const r = state.rect;
    const sx = view.x + r.x * view.s;
    const sy = view.y + r.y * view.s;
    const sw = r.w * view.s;
    const sh = r.h * view.s;
    ctx.fillStyle = "rgba(24, 24, 27, 0.6)";
    ctx.beginPath();
    ctx.rect(0, 0, size.w, size.h);
    ctx.rect(sx, sy, sw, sh);
    ctx.fill("evenodd");

    // Rule-of-thirds grid while adjusting.
    if (adjusting) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const f of [1 / 3, 2 / 3]) {
        ctx.moveTo(sx + sw * f, sy);
        ctx.lineTo(sx + sw * f, sy + sh);
        ctx.moveTo(sx, sy + sh * f);
        ctx.lineTo(sx + sw, sy + sh * f);
      }
      ctx.stroke();
    }

    // Border and handles.
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx, sy, sw, sh);
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    const arm = Math.min(18, sw / 3, sh / 3);
    ctx.beginPath();
    for (const [cx, cy, dx, dy] of [
      [sx, sy, 1, 1],
      [sx + sw, sy, -1, 1],
      [sx, sy + sh, 1, -1],
      [sx + sw, sy + sh, -1, -1],
    ]) {
      ctx.moveTo(cx + dx * arm, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * arm);
    }
    const bar = Math.min(10, sw / 6, sh / 6);
    ctx.moveTo(sx + sw / 2 - bar, sy);
    ctx.lineTo(sx + sw / 2 + bar, sy);
    ctx.moveTo(sx + sw / 2 - bar, sy + sh);
    ctx.lineTo(sx + sw / 2 + bar, sy + sh);
    ctx.moveTo(sx, sy + sh / 2 - bar);
    ctx.lineTo(sx, sy + sh / 2 + bar);
    ctx.moveTo(sx + sw, sy + sh / 2 - bar);
    ctx.lineTo(sx + sw, sy + sh / 2 + bar);
    ctx.stroke();

    // Live size while adjusting.
    if (adjusting) {
      const label = `${Math.round(r.w)} × ${Math.round(r.h)} px`;
      ctx.font = "600 12px ui-sans-serif, system-ui, sans-serif";
      const tw = ctx.measureText(label).width + 16;
      const lx = Math.min(Math.max(4, sx + sw / 2 - tw / 2), size.w - tw - 4);
      const below = sy + sh + 10 + 22 <= size.h;
      const ly = below ? sy + sh + 10 : Math.max(4, sy - 32);
      ctx.fillStyle = "rgba(24, 24, 27, 0.85)";
      ctx.beginPath();
      ctx.roundRect(lx, ly, tw, 22, 11);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "middle";
      ctx.fillText(label, lx + 8, ly + 11);
    }
  }, [ready, size, view, state, t, width, height, preview, adjusting]);

  // ---------- Pointer ----------
  const toBase = (p: Point): Point => {
    const v = live.current.view;
    return { x: (p.x - v.x) / v.s, y: (p.y - v.y) / v.s };
  };

  function local(e: PointerEvent): Point {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function hitTest(p: Point, touch: boolean): Handle | "move" | "draw" {
    const { view, state } = live.current;
    const r = state.rect;
    const sx = view.x + r.x * view.s;
    const sy = view.y + r.y * view.s;
    const ex = sx + r.w * view.s;
    const ey = sy + r.h * view.s;
    const tol = touch ? 22 : 10;
    const nearX = (x: number) => Math.abs(p.x - x) <= tol;
    const nearY = (y: number) => Math.abs(p.y - y) <= tol;
    const withinX = p.x >= sx - tol && p.x <= ex + tol;
    const withinY = p.y >= sy - tol && p.y <= ey + tol;
    if (nearX(sx) && nearY(sy)) return "nw";
    if (nearX(ex) && nearY(sy)) return "ne";
    if (nearX(sx) && nearY(ey)) return "sw";
    if (nearX(ex) && nearY(ey)) return "se";
    if (nearY(sy) && withinX) return "n";
    if (nearY(ey) && withinX) return "s";
    if (nearX(sx) && withinY) return "w";
    if (nearX(ex) && withinY) return "e";
    if (p.x > sx && p.x < ex && p.y > sy && p.y < ey) return "move";
    return "draw";
  }

  function emit(rect: Rect) {
    onChange({ ...live.current.state, intent: rect, rect }, { commit: false });
  }

  function onPointerDown(e: PointerEvent<HTMLCanvasElement>) {
    const canvas = e.currentTarget;
    canvas.focus({ preventScroll: true });
    // A first finger (or the mouse) always starts fresh, in case the browser
    // never told us an earlier finger was lifted.
    if (e.isPrimary) pointers.current.clear();
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.current.set(e.pointerId, p);

    if (pointers.current.size === 2) {
      // Second finger: undo whatever the first finger started and zoom instead.
      if (startState.current && gesture.current?.kind !== "pan") onChange(startState.current, { commit: false });
      const [a, b] = [...pointers.current.values()];
      gesture.current = {
        kind: "pinch",
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        start: live.current.view,
      };
      setAdjusting(false);
      return;
    }
    if (pointers.current.size > 2) return;

    startState.current = live.current.state;
    if (e.button === 1 || e.button === 2 || spaceDown.current) {
      gesture.current = { kind: "pan", from: p, start: live.current.view };
      canvas.style.cursor = "grabbing";
      return;
    }
    const hit = hitTest(p, e.pointerType === "touch");
    const b = toBase(p);
    const { state, bw, bh } = live.current;
    if (hit === "move") {
      gesture.current = { kind: "move", start: state.rect, from: b };
    } else if (hit === "draw") {
      if (!pointOnPicture(b.x, b.y, bw, bh, state.transform.angle)) {
        gesture.current = null;
        return;
      }
      gesture.current = { kind: "draw", origin: b, moved: false };
    } else {
      gesture.current = { kind: "resize", handle: hit, start: state.rect };
    }
    setAdjusting(true);
  }

  function onPointerMove(e: PointerEvent<HTMLCanvasElement>) {
    const p = local(e);
    const g = gesture.current;
    if (!pointers.current.has(e.pointerId)) {
      // Just hovering: show what a drag would do.
      if (e.pointerType === "mouse") {
        e.currentTarget.style.cursor = spaceDown.current ? "grab" : CURSORS[hitTest(p, false)];
      }
      return;
    }
    pointers.current.set(e.pointerId, p);
    if (!g) return;
    const { bw, bh, state, aspect } = live.current;
    const angle = state.transform.angle;
    const b = toBase(p);

    if (g.kind === "pan") {
      const { fitted, size } = live.current;
      const moved = { ...g.start, x: g.start.x + p.x - g.from.x, y: g.start.y + p.y - g.from.y };
      setCustomView(clampView(moved, fitted, size, bw, bh));
    } else if (g.kind === "pinch") {
      const [a, c] = [...pointers.current.values()];
      if (!a || !c) return;
      const dist = Math.hypot(a.x - c.x, a.y - c.y);
      const mid = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
      const { fitted, size } = live.current;
      const s = Math.min(maxZoom(fitted), Math.max(fitted.s, g.start.s * (dist / g.dist)));
      const zoomed = {
        s,
        x: mid.x - (g.mid.x - g.start.x) * (s / g.start.s),
        y: mid.y - (g.mid.y - g.start.y) * (s / g.start.s),
        quarter: g.start.quarter,
      };
      setCustomView(clampView(keepInView(zoomed, state.rect, size), fitted, size, bw, bh));
    } else if (g.kind === "move") {
      emit(moveBy(g.start, b.x - g.from.x, b.y - g.from.y, bw, bh, angle));
    } else if (g.kind === "resize") {
      emit(towards(g.start, resize(g.start, g.handle, b.x, b.y, aspect), bw, bh, angle));
    } else if (g.kind === "draw") {
      const screenDist = Math.hypot(b.x - g.origin.x, b.y - g.origin.y) * live.current.view.s;
      if (!g.moved && screenDist < 4) return;
      g.moved = true;
      const seed = { x: g.origin.x, y: g.origin.y, w: MIN_SIZE * 0.01, h: MIN_SIZE * 0.01 };
      emit(towards(seed, fromPoints(g.origin.x, g.origin.y, b.x, b.y, aspect), bw, bh, angle));
    }
  }

  function finish(e: PointerEvent<HTMLCanvasElement>) {
    if (!pointers.current.has(e.pointerId)) return; // already handled
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (pointers.current.size > 0) {
      if (g?.kind === "pinch") {
        const [rest] = [...pointers.current.values()];
        gesture.current = { kind: "pan", from: rest, start: live.current.view };
      }
      return;
    }
    gesture.current = null;
    setAdjusting(false);
    e.currentTarget.style.cursor = "";
    const changed = startState.current && startState.current !== live.current.state;
    if (g && g.kind !== "pan" && g.kind !== "pinch" && changed) {
      onChange(live.current.state, { commit: true });
    }
    startState.current = null;
  }

  // ---------- Keyboard ----------
  function onKeyDown(e: KeyboardEvent<HTMLCanvasElement>) {
    const { state, bw, bh } = live.current;
    const step = e.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      const rect = moveBy(state.rect, dx, dy, bw, bh, state.transform.angle);
      onChange({ ...state, intent: rect, rect }, { commit: true, group: "nudge" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      onApply();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (gesture.current && startState.current) {
        // Esc mid-drag: put things back as they were.
        onChange(startState.current, { commit: false });
        gesture.current = null;
        startState.current = null;
        setAdjusting(false);
      } else {
        onCancelCrop();
      }
    } else if (e.key === "+" || e.key === "=") {
      zoomStep(BUTTON_STEP);
    } else if (e.key === "-" || e.key === "_") {
      zoomStep(1 / BUTTON_STEP);
    } else if (e.key === "0") {
      setCustomView(null);
    }
  }

  return (
    <div ref={wrapRef} className="relative h-full w-full">
      <canvas
        ref={canvasRef}
        tabIndex={0}
        role="img"
        aria-label={`Crop area: ${Math.round(state.rect.w)} by ${Math.round(state.rect.h)} pixels`}
        aria-describedby={helpId}
        // Current zoom/position and crop box, for automated checks.
        data-view={`${view.s},${view.x},${view.y},${bw},${bh}`}
        data-crop={`${state.rect.x},${state.rect.y},${state.rect.w},${state.rect.h}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={onKeyDown}
        className="absolute inset-0 size-full touch-none rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-accent"
        style={{ width: size.w || "100%", height: size.h || "100%" }}
      />
      <p id={helpId} className="sr-only">
        Drag inside the box to move it, drag its edges or corners to resize, or drag outside it to draw a new one.
        Arrow keys move the box (hold Shift for bigger steps). Enter crops, Escape resets the box. Plus and minus
        zoom, 0 fits the picture. Hold Space and drag to move around when zoomed in.
      </p>
    </div>
  );
}
