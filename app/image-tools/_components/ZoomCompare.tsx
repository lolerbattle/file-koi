"use client";

import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from "react";

/** Controls a parent can call (zoom buttons, keyboard shortcuts). */
export type ZoomCompareHandle = {
  fit: () => void;
  zoomTo: (scale: number) => void;
  zoomBy: (factor: number) => void;
};

type Props = {
  ref?: Ref<ZoomCompareHandle>;
  beforeSrc: string;
  afterSrc: string;
  beforeAlt: string;
  afterAlt: string;
  /** Both pictures are drawn at this size, so they line up exactly. */
  width: number;
  height: number;
  beforeLabel: ReactNode;
  afterLabel: ReactNode;
  /** Start zoomed in (e.g. 1 = 100%) instead of fitting the whole picture. */
  initialZoom?: number;
  /** Told whenever the zoom changes, for showing "200%" etc. */
  onScaleChange?: (scale: number, isFit: boolean) => void;
  /** Extra things drawn on top, e.g. previous/next arrows. */
  children?: ReactNode;
  className?: string;
};

type Transform = { s: number; x: number; y: number };
type View = { mode: "fit" } | ({ mode: "free" } & Transform);
type Size = { w: number; h: number };
type Point = { x: number; y: number };
type Gesture =
  | { kind: "divider" }
  | { kind: "pan"; from: Point; start: Transform }
  | { kind: "pinch"; dist: number; mid: Point; start: Transform };

const MAX_ZOOM = 8;

export const CHECKERS: CSSProperties = {
  backgroundColor: "#fff",
  backgroundImage:
    "conic-gradient(#f4f4f5 25%, transparent 0 50%, #f4f4f5 0 75%, transparent 0)",
  backgroundSize: "16px 16px",
};

function fitTransform(stage: Size, iw: number, ih: number): Transform {
  const s = Math.min(stage.w / iw, stage.h / ih);
  return { s, x: (stage.w - iw * s) / 2, y: (stage.h - ih * s) / 2 };
}

/** Keeps the picture covering the view when zoomed in, and centred when it's smaller. */
function clampTransform(t: Transform, stage: Size, iw: number, ih: number): Transform {
  const dw = iw * t.s;
  const dh = ih * t.s;
  const x = dw <= stage.w ? (stage.w - dw) / 2 : Math.min(0, Math.max(stage.w - dw, t.x));
  const y = dh <= stage.h ? (stage.h - dh) / 2 : Math.min(0, Math.max(stage.h - dh, t.y));
  return { s: t.s, x, y };
}

/** Zooms to scale `s`, keeping the point (cx, cy) on screen still. */
function zoomAround(cur: Transform, s: number, cx: number, cy: number, stage: Size, iw: number, ih: number): View {
  const fit = fitTransform(stage, iw, ih);
  const ns = Math.min(MAX_ZOOM, Math.max(Math.min(fit.s, 1), s));
  if (Math.abs(ns - fit.s) <= fit.s * 0.01) return { mode: "fit" };
  const x = cx - (cx - cur.x) * (ns / cur.s);
  const y = cy - (cy - cur.y) * (ns / cur.s);
  return { mode: "free", ...clampTransform({ s: ns, x, y }, stage, iw, ih) };
}

/** Fit / 100% / 200% style buttons, shown wherever a ZoomCompare is used. */
export function ZoomButtons({
  buttons,
}: {
  buttons: { label: string; active: boolean; onClick: () => void }[];
}) {
  return (
    <div role="group" aria-label="Zoom" className="flex items-center rounded-lg border border-zinc-200 p-0.5">
      {buttons.map((b) => (
        <button
          key={b.label}
          type="button"
          aria-pressed={b.active}
          onClick={b.onClick}
          className={`rounded-md px-2.5 py-1 text-xs font-medium transition focus-visible:outline-2 focus-visible:outline-accent ${
            b.active ? "bg-accent-soft text-accent-strong" : "text-zinc-600 hover:text-zinc-900"
          }`}
        >
          {b.label}
        </button>
      ))}
    </div>
  );
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Before/after picture with a draggable divider, zoom (wheel, pinch,
 * buttons) and pan. Both sides always show exactly the same spot.
 */
export default function ZoomCompare({
  ref,
  beforeSrc,
  afterSrc,
  beforeAlt,
  afterAlt,
  width: iw,
  height: ih,
  beforeLabel,
  afterLabel,
  initialZoom,
  onScaleChange,
  children,
  className = "",
}: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Size>({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ mode: "fit" });
  const [divider, setDivider] = useState(0.5);
  const [grabbing, setGrabbing] = useState(false);

  const ready = stage.w > 0 && stage.h > 0;
  const fit = ready ? fitTransform(stage, iw, ih) : { s: 1, x: 0, y: 0 };
  const t: Transform = view.mode === "fit" ? fit : clampTransform(view, stage, iw, ih);
  const zoomedIn = ready && (iw * t.s > stage.w + 1 || ih * t.s > stage.h + 1);

  // Latest values for event handlers that live outside React's render.
  const live = useRef({ t, stage, iw, ih, zoomedIn });
  useLayoutEffect(() => {
    live.current = { t, stage, iw, ih, zoomedIn };
  });

  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const measured = useRef(false);

  function zoomTo(getScale: (cur: Transform) => number, cx?: number, cy?: number) {
    setView((prev) => {
      const { stage, iw, ih } = live.current;
      const cur = prev.mode === "fit" ? fitTransform(stage, iw, ih) : prev;
      return zoomAround(cur, getScale(cur), cx ?? stage.w / 2, cy ?? stage.h / 2, stage, iw, ih);
    });
  }

  useImperativeHandle(ref, () => ({
    fit: () => setView({ mode: "fit" }),
    zoomTo: (scale: number) => zoomTo(() => scale),
    zoomBy: (factor: number) => zoomTo((cur) => cur.s * factor),
  }));

  const onResize = useEffectEvent((size: Size) => {
    setStage(size);
    if (!measured.current) {
      measured.current = true;
      if (initialZoom) {
        const f = fitTransform(size, iw, ih);
        setView(zoomAround(f, Math.max(initialZoom, f.s), size.w / 2, size.h / 2, size, iw, ih));
      }
    }
  });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      onResize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const reportScale = useEffectEvent((s: number, isFit: boolean) => onScaleChange?.(s, isFit));
  useEffect(() => {
    if (ready) reportScale(t.s, view.mode === "fit");
  }, [ready, t.s, view.mode]);

  // Scroll-wheel / trackpad zoom. Needs a non-passive listener so the page doesn't scroll.
  const onWheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault();
    const rect = stageRef.current!.getBoundingClientRect();
    // Trackpad pinches arrive as wheel events with ctrlKey and small deltas.
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    zoomTo((cur) => cur.s * factor, e.clientX - rect.left, e.clientY - rect.top);
  });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => onWheel(e);
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, []);

  // ---------- Mouse / touch ----------

  function localPoint(e: PointerEvent): Point {
    const rect = stageRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("button")) return; // overlay buttons (e.g. previous / next)
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = localPoint(e);
    pointers.current.set(e.pointerId, p);
    const cur = live.current.t;

    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: "pinch", dist: distance(a, b), mid: midpoint(a, b), start: cur };
      setGrabbing(false);
    } else if (target.closest("[data-divider]")) {
      gesture.current = { kind: "divider" };
    } else if (live.current.zoomedIn) {
      gesture.current = { kind: "pan", from: p, start: cur };
      setGrabbing(true);
    } else {
      gesture.current = { kind: "divider" };
      setDivider(clamp01(p.x / live.current.stage.w));
    }
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(e.pointerId)) return;
    const p = localPoint(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    const { stage, iw, ih } = live.current;
    if (!g) return;

    if (g.kind === "divider") {
      setDivider(clamp01(p.x / stage.w));
    } else if (g.kind === "pan") {
      const moved = { s: g.start.s, x: g.start.x + p.x - g.from.x, y: g.start.y + p.y - g.from.y };
      setView({ mode: "free", ...clampTransform(moved, stage, iw, ih) });
    } else if (pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const mid = midpoint(a, b);
      const s = g.start.s * (distance(a, b) / g.dist);
      // Zoom around where the fingers started, and follow them as they move.
      const anchored = zoomAround(g.start, s, g.mid.x, g.mid.y, stage, iw, ih);
      if (anchored.mode === "fit") {
        setView(anchored);
      } else {
        const shifted = { s: anchored.s, x: anchored.x + mid.x - g.mid.x, y: anchored.y + mid.y - g.mid.y };
        setView({ mode: "free", ...clampTransform(shifted, stage, iw, ih) });
      }
    }
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) {
      gesture.current = null;
      setGrabbing(false);
    } else if (gesture.current?.kind === "pinch") {
      // One finger lifted: carry on panning with the other.
      const [rest] = [...pointers.current.values()];
      gesture.current = { kind: "pan", from: rest, start: live.current.t };
    }
  }

  function onDividerKey(e: KeyboardEvent) {
    const step = e.shiftKey ? 0.1 : 0.02;
    let next: number | null = null;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = divider - step;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = divider + step;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = 1;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation(); // don't also trigger the parent's arrow-key shortcuts
    setDivider(clamp01(next));
  }

  const imageStyle: CSSProperties = {
    position: "absolute",
    left: 0,
    top: 0,
    width: iw * t.s,
    height: ih * t.s,
    maxWidth: "none",
    transform: `translate(${t.x}px, ${t.y}px)`,
    // From 200% up, show real pixels so fine differences are visible.
    imageRendering: t.s >= 2 ? "pixelated" : "auto",
  };

  return (
    <div
      ref={stageRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className={`relative min-h-0 touch-none overflow-hidden select-none ${
        zoomedIn ? (grabbing ? "cursor-grabbing" : "cursor-grab") : "cursor-ew-resize"
      } ${className}`}
      style={CHECKERS}
    >
      {ready && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob: URL */}
          <img src={afterSrc} alt={afterAlt} draggable={false} style={imageStyle} />
          <div className="absolute inset-0" style={{ clipPath: `inset(0 ${(1 - divider) * 100}% 0 0)` }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- local blob: URL */}
            <img src={beforeSrc} alt={beforeAlt} draggable={false} style={{ ...imageStyle, ...CHECKERS }} />
          </div>
        </>
      )}

      {/* Divider: drag it, or focus it and use the arrow keys. */}
      <div
        data-divider
        role="slider"
        tabIndex={0}
        aria-label="Divider between before and after"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(divider * 100)}
        aria-valuetext={`${Math.round(divider * 100)}% before`}
        onKeyDown={onDividerKey}
        className="group absolute inset-y-0 z-10 w-8 -translate-x-1/2 cursor-ew-resize focus-visible:outline-none"
        style={{ left: `${divider * 100}%` }}
      >
        <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(24,24,27,0.2)]" />
        <span className="absolute top-1/2 left-1/2 flex size-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-zinc-700 shadow-md group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-accent">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 7l-5 5 5 5M15 7l5 5-5 5" />
          </svg>
        </span>
      </div>

      <span className="pointer-events-none absolute top-3 left-3 z-10 flex items-center gap-1.5 rounded-full bg-zinc-900/75 px-3 py-1 text-xs font-medium text-white">
        {beforeLabel}
      </span>
      <span className="pointer-events-none absolute top-3 right-3 z-10 flex items-center gap-1.5 rounded-full bg-zinc-900/75 px-3 py-1 text-xs font-medium text-white">
        {afterLabel}
      </span>

      {children}
    </div>
  );
}
