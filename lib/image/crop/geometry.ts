/**
 * Maths for Crop & rotate. Everything here is plain functions with no
 * browser APIs, so it's easy to reason about (and to test).
 *
 * Coordinates: the "base" picture is the original after quarter turns and
 * flips. The crop box is an upright rectangle in base pixels. Straightening
 * rotates the base picture by a small angle around its centre, underneath
 * the crop box; the box must stay fully on the picture (no empty corners).
 */

export type Rect = { x: number; y: number; w: number; h: number };

export type Transform = {
  /** Quarter turns clockwise: 0–3. */
  quarter: 0 | 1 | 2 | 3;
  flipH: boolean;
  flipV: boolean;
  /** Straighten angle in degrees, −45 to 45. */
  angle: number;
};

export const IDENTITY: Transform = { quarter: 0, flipH: false, flipV: false, angle: 0 };
export const MIN_SIZE = 8; // smallest crop, in pixels

export function baseSize(w: number, h: number, t: Transform) {
  return t.quarter % 2 === 1 ? { bw: h, bh: w } : { bw: w, bh: h };
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Rotates (x, y) by −θ around the base centre: "where is this point on the picture?" */
function toPicture(px: number, py: number, bw: number, bh: number, angle: number) {
  const a = -rad(angle);
  const dx = px - bw / 2;
  const dy = py - bh / 2;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}

/** Is the whole box on the picture (allowing for straightening)? */
export function fits(r: Rect, bw: number, bh: number, angle: number): boolean {
  const eps = 0.01;
  for (const [cx, cy] of [
    [r.x, r.y],
    [r.x + r.w, r.y],
    [r.x, r.y + r.h],
    [r.x + r.w, r.y + r.h],
  ]) {
    const q = toPicture(cx, cy, bw, bh, angle);
    if (Math.abs(q.x) > bw / 2 + eps || Math.abs(q.y) > bh / 2 + eps) return false;
  }
  return r.w >= 1 && r.h >= 1;
}

/** Is a single point on the (straightened) picture? */
export function pointOnPicture(px: number, py: number, bw: number, bh: number, angle: number): boolean {
  const q = toPicture(px, py, bw, bh, angle);
  return Math.abs(q.x) <= bw / 2 && Math.abs(q.y) <= bh / 2;
}

/**
 * Shrinks the box around its centre (keeping its shape) until it fits on
 * the straightened picture. This is the "auto-zoom" that avoids empty corners.
 */
export function fitRect(r: Rect, bw: number, bh: number, angle: number): Rect {
  const a = -rad(angle);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  let cx = r.x + r.w / 2;
  let cy = r.y + r.h / 2;
  // A centre off the picture can't be rescued by shrinking: start from the middle.
  if (!pointOnPicture(cx, cy, bw, bh, angle)) {
    cx = bw / 2;
    cy = bh / 2;
  }
  const qx = (cx - bw / 2) * cos - (cy - bh / 2) * sin;
  const qy = (cx - bw / 2) * sin + (cy - bh / 2) * cos;
  // When tilted, keep corners a pixel and a half inside the picture so
  // edge pixels never blend with the empty space around it.
  const m = angle ? 1.5 : 0;
  const hw = bw / 2 - m;
  const hh = bh / 2 - m;

  let s = 1;
  for (const [dx, dy] of [
    [r.w / 2, r.h / 2],
    [-r.w / 2, r.h / 2],
    [r.w / 2, -r.h / 2],
    [-r.w / 2, -r.h / 2],
  ]) {
    const bx = dx * cos - dy * sin;
    const by = dx * sin + dy * cos;
    if (bx > 0) s = Math.min(s, (hw - qx) / bx);
    if (bx < 0) s = Math.min(s, (-hw - qx) / bx);
    if (by > 0) s = Math.min(s, (hh - qy) / by);
    if (by < 0) s = Math.min(s, (-hh - qy) / by);
  }
  s = Math.max(0, s) * 0.9999;
  const w = r.w * s;
  const h = r.h * s;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** Biggest box with this shape (width ÷ height), centred on the picture. */
export function largest(bw: number, bh: number, angle: number, aspect: number | null): Rect {
  let w = bw;
  let h = bh;
  if (aspect) {
    w = Math.min(bw, bh * aspect);
    h = w / aspect;
  }
  return fitRect({ x: (bw - w) / 2, y: (bh - h) / 2, w, h }, bw, bh, angle);
}

const lerp = (a: Rect, b: Rect, t: number): Rect => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  w: a.w + (b.w - a.w) * t,
  h: a.h + (b.h - a.h) * t,
});

/** Goes as far from `from` towards `to` as possible while still fitting. */
export function towards(from: Rect, to: Rect, bw: number, bh: number, angle: number): Rect {
  if (fits(to, bw, bh, angle)) return to;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (fits(lerp(from, to, mid), bw, bh, angle)) lo = mid;
    else hi = mid;
  }
  return lerp(from, to, lo);
}

/** Moves the box, sliding along edges rather than sticking to them. */
export function moveBy(r: Rect, dx: number, dy: number, bw: number, bh: number, angle: number): Rect {
  const afterX = towards(r, { ...r, x: r.x + dx }, bw, bh, angle);
  return towards(afterX, { ...afterX, y: afterX.y + dy }, bw, bh, angle);
}

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/**
 * New box when dragging a handle to (px, py), keeping the opposite side
 * fixed. With a fixed shape, corners follow the bigger movement and edges
 * grow evenly in the other direction.
 */
export function resize(start: Rect, handle: Handle, px: number, py: number, aspect: number | null): Rect {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  if (handle.includes("w")) left = Math.min(px, right - MIN_SIZE);
  if (handle.includes("e")) right = Math.max(px, left + MIN_SIZE);
  if (handle.includes("n")) top = Math.min(py, bottom - MIN_SIZE);
  if (handle.includes("s")) bottom = Math.max(py, top + MIN_SIZE);
  let w = right - left;
  let h = bottom - top;

  if (aspect) {
    if (handle === "n" || handle === "s") {
      w = h * aspect;
      left = start.x + start.w / 2 - w / 2;
    } else if (handle === "e" || handle === "w") {
      h = w / aspect;
      top = start.y + start.h / 2 - h / 2;
    } else {
      // Corner: follow whichever direction moved more.
      if (w / h > aspect) h = w / aspect;
      else w = h * aspect;
      if (handle.includes("w")) left = right - w;
      if (handle.includes("n")) top = bottom - h;
    }
  }
  return { x: left, y: top, w, h };
}

/** A box drawn from one point to another (optionally with a fixed shape). */
export function fromPoints(x0: number, y0: number, x1: number, y1: number, aspect: number | null): Rect {
  let w = Math.max(MIN_SIZE, Math.abs(x1 - x0));
  let h = Math.max(MIN_SIZE, Math.abs(y1 - y0));
  if (aspect) {
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;
  }
  return { x: x1 >= x0 ? x0 : x0 - w, y: y1 >= y0 ? y0 : y0 - h, w, h };
}

// ---------- Quarter turns and flips ----------
// These change the base picture, so the crop box is carried along with it.

function rectAfterCW(r: Rect, bh: number): Rect {
  return { x: bh - (r.y + r.h), y: r.x, w: r.h, h: r.w };
}

function rectAfterCCW(r: Rect, bw: number): Rect {
  return { x: r.y, y: bw - (r.x + r.w), w: r.h, h: r.w };
}

/** Turn 90° clockwise (dir = 1) or anticlockwise (dir = −1). */
export function turn(t: Transform, rects: Rect[], w: number, h: number, dir: 1 | -1) {
  const { bw, bh } = baseSize(w, h, t);
  // With one flip active, turning the picture clockwise is a turn the other way underneath.
  const mirrored = t.flipH !== t.flipV;
  const step = (dir === 1) !== mirrored ? 1 : 3;
  const quarter = ((t.quarter + step) % 4) as Transform["quarter"];
  const moved = rects.map((r) => (dir === 1 ? rectAfterCW(r, bh) : rectAfterCCW(r, bw)));
  return { transform: { ...t, quarter }, rects: moved };
}

/** Mirror left↔right ("h") or top↔bottom ("v"). The straighten tilt mirrors too. */
export function flip(t: Transform, rects: Rect[], w: number, h: number, axis: "h" | "v") {
  const { bw, bh } = baseSize(w, h, t);
  const moved = rects.map((r) =>
    axis === "h" ? { ...r, x: bw - (r.x + r.w) } : { ...r, y: bh - (r.y + r.h) },
  );
  const next =
    axis === "h" ? { ...t, flipH: !t.flipH, angle: -t.angle } : { ...t, flipV: !t.flipV, angle: -t.angle };
  return { transform: next, rects: moved };
}

/** Whole pixels for saving: never larger than the box, always at least 1×1. */
export function pixelRect(r: Rect): Rect {
  const x = Math.round(r.x);
  const y = Math.round(r.y);
  return { x, y, w: Math.max(1, Math.round(r.x + r.w) - x), h: Math.max(1, Math.round(r.y + r.h) - y) };
}

/**
 * Draws the original picture in base coordinates (quarter turns, flips and
 * straightening applied). Shared by the editor preview and the final save.
 */
export function applyTransform(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  t: Transform,
  w: number,
  h: number,
) {
  const { bw, bh } = baseSize(w, h, t);
  ctx.translate(bw / 2, bh / 2);
  if (t.angle) ctx.rotate(rad(t.angle));
  ctx.scale(t.flipH ? -1 : 1, t.flipV ? -1 : 1);
  if (t.quarter) ctx.rotate((t.quarter * Math.PI) / 2);
  ctx.translate(-w / 2, -h / 2);
}
