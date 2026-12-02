import type { Annotation, Point, Rect } from "./types";

/** Size of a sticky note's icon on the page, in page units. */
export const STICKY_SIZE = 22;
/** Text box line height, as a multiple of the font size. */
export const LINE_HEIGHT = 1.25;
/** Smallest box a shape or text box can be resized to. */
export const MIN_SIZE = 6;
/** Font used for text boxes. Arial has the same letter widths as Helvetica, which saved PDFs use. */
export const TEXT_FONT = "Helvetica, Arial, sans-serif";

export type Measure = (text: string, fontSize: number) => number;

export function rectFromPoints(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

export function union(rects: Rect[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function inflate(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, w: r.w + 2 * by, h: r.h + 2 * by };
}

/** Splits typed text into lines that fit `width` (long words are broken). */
export function wrapText(text: string, width: number, fontSize: number, measure: Measure): string[] {
  const out: string[] = [];
  const fits = (s: string) => measure(s, fontSize) <= width;
  for (const para of text.split("\n")) {
    let line = "";
    for (const token of para.split(/(\s+)/)) {
      if (!token) continue;
      if (fits(line + token)) {
        line += token;
        continue;
      }
      if (line.trim()) out.push(line.trimEnd());
      line = "";
      if (/^\s+$/.test(token)) continue;
      if (fits(token)) {
        line = token;
        continue;
      }
      // A single word wider than the box: break it letter by letter.
      for (const ch of token) {
        if (line && !fits(line + ch)) {
          out.push(line);
          line = "";
        }
        line += ch;
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

export function textBoxHeight(lines: number, fontSize: number): number {
  return Math.max(1, lines) * fontSize * LINE_HEIGHT;
}

/** Where line `i` of a text box sits (its baseline), measured down from the box's top. */
export function baselineOffset(i: number, fontSize: number): number {
  const lh = fontSize * LINE_HEIGHT;
  return i * lh + (lh - fontSize) / 2 + fontSize * 0.8;
}

/** The area an annotation covers, in page units (without line thickness). */
export function bounds(a: Annotation, measure: Measure): Rect {
  switch (a.kind) {
    case "highlight":
    case "underline":
    case "strike":
      return union(a.rects);
    case "sticky":
      return { x: a.at.x, y: a.at.y, w: STICKY_SIZE, h: STICKY_SIZE };
    case "text": {
      const lines = wrapText(a.text || " ", a.w, a.fontSize, measure).length;
      return { x: a.x, y: a.y, w: a.w, h: textBoxHeight(lines, a.fontSize) };
    }
    case "ink":
      return union(a.points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })));
    case "rect":
    case "ellipse":
      return a.rect;
    case "line":
    case "arrow":
      return rectFromPoints(a.from, a.to);
  }
}

/** Whether an annotation can be dragged to a new spot. Text marks stay on their text. */
export function canMove(a: Annotation): boolean {
  return a.kind !== "highlight" && a.kind !== "underline" && a.kind !== "strike";
}

export function moved(a: Annotation, dx: number, dy: number): Annotation {
  const p = (q: Point) => ({ x: q.x + dx, y: q.y + dy });
  switch (a.kind) {
    case "highlight":
    case "underline":
    case "strike":
      return a;
    case "sticky":
      return { ...a, at: p(a.at) };
    case "text":
      return { ...a, x: a.x + dx, y: a.y + dy };
    case "ink":
      return { ...a, points: a.points.map(p) };
    case "rect":
    case "ellipse":
      return { ...a, rect: { ...a.rect, x: a.rect.x + dx, y: a.rect.y + dy } };
    case "line":
    case "arrow":
      return { ...a, from: p(a.from), to: p(a.to) };
  }
}

/** Resize handles: corners and edges of the box, or the two ends of a line. */
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "from" | "to";

export function handlesFor(a: Annotation): Handle[] {
  switch (a.kind) {
    case "rect":
    case "ellipse":
    case "ink":
      return ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
    case "text":
      return ["e", "w"];
    case "line":
    case "arrow":
      return ["from", "to"];
    default:
      return [];
  }
}

export function handlePoint(h: Handle, r: Rect, a: Annotation): Point {
  if (h === "from" && (a.kind === "line" || a.kind === "arrow")) return a.from;
  if (h === "to" && (a.kind === "line" || a.kind === "arrow")) return a.to;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const x = h.includes("w") ? r.x : h.includes("e") ? r.x + r.w : cx;
  const y = h.includes("n") ? r.y : h.includes("s") ? r.y + r.h : cy;
  return { x, y };
}

/**
 * Resizes `start` (the annotation when the drag began, whose box was
 * `box`) so that handle `h` sits at `to`. `square` keeps the proportions.
 */
export function resized(start: Annotation, box: Rect, h: Handle, to: Point, square: boolean): Annotation {
  if (start.kind === "line" || start.kind === "arrow") {
    if (h === "from") return { ...start, from: square ? snapAngle(start.to, to) : to };
    if (h === "to") return { ...start, to: square ? snapAngle(start.from, to) : to };
    return start;
  }
  let x0 = box.x, y0 = box.y, x1 = box.x + box.w, y1 = box.y + box.h;
  if (h.includes("w")) x0 = Math.min(to.x, x1 - MIN_SIZE);
  if (h.includes("e")) x1 = Math.max(to.x, x0 + MIN_SIZE);
  if (h.includes("n")) y0 = Math.min(to.y, y1 - MIN_SIZE);
  if (h.includes("s")) y1 = Math.max(to.y, y0 + MIN_SIZE);
  if (square && h.length === 2 && box.w > 0 && box.h > 0) {
    const ratio = box.w / box.h;
    const w = x1 - x0, hgt = y1 - y0;
    if (w / hgt > ratio) {
      const nw = hgt * ratio;
      if (h.includes("w")) x0 = x1 - nw;
      else x1 = x0 + nw;
    } else {
      const nh = w / ratio;
      if (h.includes("n")) y0 = y1 - nh;
      else y1 = y0 + nh;
    }
  }
  const next: Rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  switch (start.kind) {
    case "rect":
    case "ellipse":
      return { ...start, rect: next };
    case "text":
      return { ...start, x: next.x, w: next.w };
    case "ink": {
      const sx = box.w > 0 ? next.w / box.w : 1;
      const sy = box.h > 0 ? next.h / box.h : 1;
      return {
        ...start,
        points: start.points.map((p) => ({ x: next.x + (p.x - box.x) * sx, y: next.y + (p.y - box.y) * sy })),
      };
    }
    default:
      return start;
  }
}

/** Snaps the line from `a` to `b` to the nearest 45°. */
export function snapAngle(a: Point, b: Point): Point {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: a.x + Math.cos(angle) * len, y: a.y + Math.sin(angle) * len };
}

/** Makes the box from `a` to `b` a square (Shift while drawing). */
export function squareFrom(a: Point, b: Point): Point {
  const s = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  return { x: a.x + Math.sign(b.x - a.x || 1) * s, y: a.y + Math.sign(b.y - a.y || 1) * s };
}

export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** True if the eraser at `p` (radius `r`) touches the pen stroke. */
export function touchesStroke(points: Point[], width: number, p: Point, r: number): boolean {
  const reach = r + width / 2;
  if (points.length === 1) return Math.hypot(p.x - points[0].x, p.y - points[0].y) <= reach;
  for (let i = 1; i < points.length; i++) {
    if (distToSegment(p, points[i - 1], points[i]) <= reach) return true;
  }
  return false;
}

/** The two short lines of an arrowhead at `to`. */
export function arrowHead(from: Point, to: Point, width: number): [Point, Point] {
  const size = Math.max(8, width * 3.5);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const spread = Math.PI / 7;
  return [
    { x: to.x - size * Math.cos(angle - spread), y: to.y - size * Math.sin(angle - spread) },
    { x: to.x - size * Math.cos(angle + spread), y: to.y - size * Math.sin(angle + spread) },
  ];
}

/** Drops pen points that are too close together to matter. */
export function addPoint(points: Point[], p: Point, minGap: number): Point[] {
  const last = points[points.length - 1];
  if (last && Math.hypot(p.x - last.x, p.y - last.y) < minGap) return points;
  return [...points, p];
}

/** SVG path for a smooth pen stroke through the points. */
export function smoothPath(points: Point[]): string {
  if (points.length === 0) return "";
  const f = (n: number) => Math.round(n * 100) / 100;
  if (points.length < 3) {
    return `M${f(points[0].x)} ${f(points[0].y)}` + points.slice(1).map((p) => ` L${f(p.x)} ${f(p.y)}`).join("") +
      (points.length === 1 ? ` L${f(points[0].x + 0.01)} ${f(points[0].y)}` : "");
  }
  let d = `M${f(points[0].x)} ${f(points[0].y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const mx = (points[i].x + points[i + 1].x) / 2;
    const my = (points[i].y + points[i + 1].y) / 2;
    d += ` Q${f(points[i].x)} ${f(points[i].y)} ${f(mx)} ${f(my)}`;
  }
  const last = points[points.length - 1];
  return d + ` L${f(last.x)} ${f(last.y)}`;
}

/**
 * The same smooth stroke as smoothPath, as a list of drawing steps that
 * both the PDF and picture savers can follow.
 */
export type PathStep =
  | { op: "M"; p: Point }
  | { op: "L"; p: Point }
  | { op: "Q"; c: Point; p: Point };

export function smoothSteps(points: Point[]): PathStep[] {
  if (points.length === 0) return [];
  const steps: PathStep[] = [{ op: "M", p: points[0] }];
  if (points.length === 1) return [...steps, { op: "L", p: { x: points[0].x + 0.01, y: points[0].y } }];
  if (points.length === 2) return [...steps, { op: "L", p: points[1] }];
  for (let i = 1; i < points.length - 1; i++) {
    steps.push({
      op: "Q",
      c: points[i],
      p: { x: (points[i].x + points[i + 1].x) / 2, y: (points[i].y + points[i + 1].y) / 2 },
    });
  }
  steps.push({ op: "L", p: points[points.length - 1] });
  return steps;
}

/** The sticky note icon: a square with three "writing" lines, used on screen and when saving. */
export function stickyIcon(at: Point): { box: Rect; lines: [Point, Point][] } {
  const s = STICKY_SIZE;
  const line = (fy: number, fx: number): [Point, Point] => [
    { x: at.x + s * 0.24, y: at.y + s * fy },
    { x: at.x + s * fx, y: at.y + s * fy },
  ];
  return { box: { x: at.x, y: at.y, w: s, h: s }, lines: [line(0.33, 0.76), line(0.5, 0.76), line(0.67, 0.58)] };
}

/** Markup line positions within a text box: underline near the bottom, strike through the middle. */
export function markupLine(kind: "underline" | "strike", r: Rect): { y: number; width: number } {
  const width = Math.max(0.75, r.h / 14);
  return kind === "underline" ? { y: r.y + r.h - width / 2 - r.h * 0.04, width } : { y: r.y + r.h * 0.55, width };
}

export function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
