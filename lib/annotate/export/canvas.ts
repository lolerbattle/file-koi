/**
 * Draws annotations onto a picture (used when saving pictures). Positions
 * are page units; the caller scales the canvas to the picture's pixels.
 */
import { colorHex, edgeHex } from "../colors";
import {
  arrowHead,
  baselineOffset,
  markupLine,
  smoothSteps,
  stickyIcon,
  wrapText,
  TEXT_FONT,
} from "../geometry";
import type { Label } from "../labels";
import type { Annotation, Rect } from "../types";

type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function rectPath(ctx: Ctx, r: Rect) {
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
}

export function drawAnnotations(ctx: Ctx, annotations: Annotation[], labels: Label[]) {
  for (const a of annotations) {
    ctx.save();
    drawOne(ctx, a, labels);
    ctx.restore();
  }
}

function drawOne(ctx: Ctx, a: Annotation, labels: Label[]) {
  const hex = colorHex(a.kind, a.color, labels);
  ctx.strokeStyle = hex;
  ctx.fillStyle = hex;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (a.kind) {
    case "highlight":
      ctx.globalCompositeOperation = "multiply";
      for (const r of a.rects) ctx.fillRect(r.x, r.y, r.w, r.h);
      return;
    case "underline":
    case "strike":
      for (const r of a.rects) {
        const { y, width } = markupLine(a.kind, r);
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(r.x, y);
        ctx.lineTo(r.x + r.w, y);
        ctx.stroke();
      }
      return;
    case "sticky": {
      const icon = stickyIcon(a.at);
      ctx.fillRect(icon.box.x, icon.box.y, icon.box.w, icon.box.h);
      ctx.strokeStyle = edgeHex(a.color, labels);
      ctx.lineWidth = 1.2;
      ctx.lineJoin = "miter";
      ctx.strokeRect(icon.box.x + 0.6, icon.box.y + 0.6, icon.box.w - 1.2, icon.box.h - 1.2);
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (const [p, q] of icon.lines) {
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();
      return;
    }
    case "text": {
      ctx.font = `${a.fontSize}px ${TEXT_FONT}`;
      const measure = (s: string, size: number) => {
        ctx.font = `${size}px ${TEXT_FONT}`;
        return ctx.measureText(s).width;
      };
      const lines = wrapText(a.text, a.w, a.fontSize, measure);
      ctx.font = `${a.fontSize}px ${TEXT_FONT}`;
      ctx.textBaseline = "alphabetic";
      lines.forEach((line, i) => ctx.fillText(line, a.x, a.y + baselineOffset(i, a.fontSize)));
      return;
    }
    case "ink": {
      ctx.lineWidth = a.width;
      ctx.beginPath();
      for (const s of smoothSteps(a.points)) {
        if (s.op === "M") ctx.moveTo(s.p.x, s.p.y);
        else if (s.op === "L") ctx.lineTo(s.p.x, s.p.y);
        else ctx.quadraticCurveTo(s.c.x, s.c.y, s.p.x, s.p.y);
      }
      ctx.stroke();
      return;
    }
    case "rect":
      ctx.lineWidth = a.width;
      ctx.lineJoin = "miter";
      rectPath(ctx, a.rect);
      ctx.stroke();
      return;
    case "ellipse":
      ctx.lineWidth = a.width;
      ctx.beginPath();
      ctx.ellipse(
        a.rect.x + a.rect.w / 2,
        a.rect.y + a.rect.h / 2,
        Math.max(0.01, a.rect.w / 2),
        Math.max(0.01, a.rect.h / 2),
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      return;
    case "line":
    case "arrow": {
      ctx.lineWidth = a.width;
      ctx.beginPath();
      ctx.moveTo(a.from.x, a.from.y);
      ctx.lineTo(a.to.x, a.to.y);
      if (a.kind === "arrow") {
        const [l, r] = arrowHead(a.from, a.to, a.width);
        ctx.moveTo(l.x, l.y);
        ctx.lineTo(a.to.x, a.to.y);
        ctx.lineTo(r.x, r.y);
      }
      ctx.stroke();
      return;
    }
  }
}
