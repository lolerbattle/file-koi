"use client";

import { memo } from "react";
import { colorHex, edgeHex } from "@/lib/annotate/colors";
import {
  arrowHead,
  baselineOffset,
  markupLine,
  smoothPath,
  stickyIcon,
  textBoxHeight,
  wrapText,
  TEXT_FONT,
} from "@/lib/annotate/geometry";
import { measureText } from "@/lib/annotate/measure";
import type { Label } from "@/lib/annotate/labels";
import type { Annotation } from "@/lib/annotate/types";

type Props = {
  a: Annotation;
  /** Colour labels (text marks and sticky notes take their colour from these). */
  labels: Label[];
  /** Screen pixels per page unit (to keep click areas a sensible size). */
  scale: number;
  /** Whether it reacts to clicks (Select tool, or a note that can be opened). */
  interactive: boolean;
  /** Hide the drawn text (while it's being typed in a text box). */
  hideText?: boolean;
  onPointerDown?: (e: React.PointerEvent, a: Annotation) => void;
  onDoubleClick?: (a: Annotation) => void;
};

/** One annotation, drawn in SVG in page units. */
function AnnotationShape({ a, labels, scale, interactive, hideText, onPointerDown, onDoubleClick }: Props) {
  const hex = colorHex(a.kind, a.color, labels);
  const hitWidth = Math.max(10 / scale, "width" in a ? a.width : 0);
  const events = {
    "data-annot-id": a.id,
    onPointerDown: onPointerDown ? (e: React.PointerEvent) => onPointerDown(e, a) : undefined,
    onDoubleClick: onDoubleClick ? () => onDoubleClick(a) : undefined,
    style: { pointerEvents: interactive ? "auto" : "none", cursor: interactive ? "pointer" : undefined } as const,
  };

  switch (a.kind) {
    case "highlight":
      return (
        <g {...events}>
          {/* The colour itself is painted by HighlightPaint, underneath; this is what you click. */}
          {a.rects.map((r, i) => (
            <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill="transparent" />
          ))}
        </g>
      );
    case "underline":
    case "strike": {
      const kind = a.kind;
      return (
        <g {...events}>
          {a.rects.map((r, i) => {
            const { y, width } = markupLine(kind, r);
            return (
              <g key={i}>
                <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="transparent" />
                <line x1={r.x} y1={y} x2={r.x + r.w} y2={y} stroke={hex} strokeWidth={width} strokeLinecap="round" />
              </g>
            );
          })}
        </g>
      );
    }
    case "sticky": {
      const icon = stickyIcon(a.at);
      return (
        <g {...events} style={{ ...events.style, pointerEvents: "auto", cursor: "pointer" }}>
          <rect
            x={icon.box.x}
            y={icon.box.y}
            width={icon.box.w}
            height={icon.box.h}
            fill={hex}
            stroke={edgeHex(a.color, labels)}
            strokeWidth={1.2}
            rx={1.5}
            filter="drop-shadow(0 1px 1px rgba(0,0,0,0.25))"
          />
          {icon.lines.map(([p, q], i) => (
            <line key={i} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={edgeHex(a.color, labels)} strokeWidth={1.4} strokeLinecap="round" />
          ))}
          <title>{a.note ? a.note : "Sticky note (empty)"}</title>
        </g>
      );
    }
    case "text": {
      const lines = wrapText(a.text, a.w, a.fontSize, measureText);
      const h = textBoxHeight(lines.length, a.fontSize);
      return (
        <g {...events}>
          <rect x={a.x} y={a.y} width={a.w} height={h} fill="transparent" />
          {!hideText &&
            lines.map((line, i) => (
              <text
                key={i}
                x={a.x}
                y={a.y + baselineOffset(i, a.fontSize)}
                fontFamily={TEXT_FONT}
                fontSize={a.fontSize}
                fill={hex}
                style={{ whiteSpace: "pre" }}
              >
                {line}
              </text>
            ))}
        </g>
      );
    }
    case "ink": {
      const d = smoothPath(a.points);
      return (
        <g {...events}>
          <path d={d} fill="none" stroke="transparent" strokeWidth={hitWidth} strokeLinecap="round" strokeLinejoin="round" />
          <path d={d} fill="none" stroke={hex} strokeWidth={a.width} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    }
    case "rect":
      return (
        <g {...events}>
          <rect x={a.rect.x} y={a.rect.y} width={a.rect.w} height={a.rect.h} fill="none" stroke="transparent" strokeWidth={hitWidth} />
          <rect x={a.rect.x} y={a.rect.y} width={a.rect.w} height={a.rect.h} fill="none" stroke={hex} strokeWidth={a.width} />
        </g>
      );
    case "ellipse": {
      const cx = a.rect.x + a.rect.w / 2, cy = a.rect.y + a.rect.h / 2;
      return (
        <g {...events}>
          <ellipse cx={cx} cy={cy} rx={a.rect.w / 2} ry={a.rect.h / 2} fill="none" stroke="transparent" strokeWidth={hitWidth} />
          <ellipse cx={cx} cy={cy} rx={a.rect.w / 2} ry={a.rect.h / 2} fill="none" stroke={hex} strokeWidth={a.width} />
        </g>
      );
    }
    case "line":
    case "arrow": {
      const head = a.kind === "arrow" ? arrowHead(a.from, a.to, a.width) : null;
      const d =
        `M${a.from.x} ${a.from.y} L${a.to.x} ${a.to.y}` +
        (head ? ` M${head[0].x} ${head[0].y} L${a.to.x} ${a.to.y} L${head[1].x} ${head[1].y}` : "");
      return (
        <g {...events}>
          <path d={d} fill="none" stroke="transparent" strokeWidth={hitWidth} strokeLinecap="round" />
          <path d={d} fill="none" stroke={hex} strokeWidth={a.width} strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    }
  }
}

export default memo(AnnotationShape);

/**
 * The colour of highlights, in their own layer that blends with the page
 * like a real highlighter (the words underneath stay readable).
 */
export function HighlightPaint({
  list,
  labels,
  width,
  height,
}: {
  list: Annotation[];
  labels: Label[];
  width: number;
  height: number;
}) {
  const marks = list.filter((a) => a.kind === "highlight");
  if (!marks.length) return null;
  return (
    <svg
      className="pointer-events-none absolute inset-0 z-[1] h-full w-full"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      style={{ mixBlendMode: "multiply" }}
      aria-hidden="true"
    >
      {marks.map((a) =>
        a.kind === "highlight"
          ? a.rects.map((r, i) => (
              <rect key={`${a.id}-${i}`} x={r.x} y={r.y} width={r.w} height={r.h} fill={colorHex(a.kind, a.color, labels)} />
            ))
          : null,
      )}
    </svg>
  );
}
