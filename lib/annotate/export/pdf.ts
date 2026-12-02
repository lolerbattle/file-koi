/**
 * Saves annotations into a PDF with pdf-lib.
 *
 * "editable": each one becomes a real PDF annotation (Highlight, Underline,
 * StrikeOut, Text, FreeText, Ink, Square, Circle, Line) that Acrobat,
 * Preview and Edge can still edit. Each carries its own drawn appearance,
 * so every viewer shows it the same way.
 *
 * "flat": the same drawings are painted into the page itself.
 *
 * Annotations already in the file are left exactly as they were.
 */
import {
  LineCapStyle,
  LineJoinStyle,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFString,
  StandardFonts,
  appendBezierCurve,
  appendQuadraticCurve,
  closePath,
  drawObject,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setFillingRgbColor,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  stroke,
  beginText,
  endText,
  setFontAndSize,
  moveText,
  showText,
  type PDFFont,
  type PDFOperator,
  type PDFPage,
  type PDFRef,
  type PDFContext,
} from "pdf-lib";
import { colorHex, edgeHex, rgb01 } from "../colors";
import {
  arrowHead,
  baselineOffset,
  inflate,
  markupLine,
  smoothSteps,
  stickyIcon,
  textBoxHeight,
  union,
  wrapText,
} from "../geometry";
import type { SaveMode, SaveNote } from "../exportTypes";
import { labelOf, type Label } from "../labels";
import type { Annotation, PageInfo, Point, Rect } from "../types";

type Matrix = [number, number, number, number, number, number];

/** Apply `second` after `first`. */
function then(first: Matrix, second: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [
    a1 * a2 + b1 * c2,
    a1 * b2 + b1 * d2,
    c1 * a2 + d1 * c2,
    c1 * b2 + d1 * d2,
    e1 * a2 + f1 * c2 + e2,
    e1 * b2 + f1 * d2 + f2,
  ];
}

function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

function apply([a, b, c, d, e, f]: Matrix, p: Point): Point {
  return { x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f };
}

export class ProtectedPdfError extends Error {}

export async function savePdf(
  bytes: ArrayBuffer,
  pageInfo: PageInfo[],
  annotations: Annotation[],
  mode: SaveMode,
  labels: Label[],
): Promise<{ bytes: Uint8Array; notes: SaveNote[] }> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (e) {
    if ((e as Error)?.name === "EncryptedPDFError" || /encrypt/i.test(String((e as Error)?.message))) {
      throw new ProtectedPdfError();
    }
    throw e;
  }
  const notes = new Set<SaveNote>();
  const pages = doc.getPages();
  const needsFont = annotations.some((a) => a.kind === "text");
  const font = needsFont ? await doc.embedFont(StandardFonts.Helvetica) : null;
  const ctx = doc.context;
  const multiply = ctx.register(ctx.obj({ Type: "ExtGState", BM: "Multiply" }));
  const wrapped = new Set<number>();
  let formCount = 0;

  const byPage = new Map<number, Annotation[]>();
  for (const a of annotations) {
    if (!byPage.has(a.page)) byPage.set(a.page, []);
    byPage.get(a.page)!.push(a);
  }

  for (const [index, list] of byPage) {
    const page = pages[index];
    const info = pageInfo[index];
    if (!page || !info?.transform) continue;
    const toPdf = invert(info.transform);

    for (const a of list) {
      const drawing = draw(a, font, notes, labels);
      if (!drawing) continue;
      const box = inflate(drawing.box, 1);
      // Form space: the annotation's box with y pointing up, origin at its bottom-left.
      const formToView: Matrix = [1, 0, 0, -1, box.x, box.y + box.h];
      const matrix = then(formToView, toPdf);
      const resources: { ExtGState?: { GS0: PDFRef }; Font?: { Helv: PDFRef } } = {};
      if (drawing.multiply) resources.ExtGState = { GS0: multiply };
      if (drawing.usesFont && font) resources.Font = { Helv: font.ref };
      const ops = drawing.ops((p) => ({ x: p.x - box.x, y: box.y + box.h - p.y }));
      const form = ctx.register(
        ctx.formXObject(ops, { BBox: [0, 0, box.w, box.h], Matrix: matrix, Resources: resources }),
      );

      if (mode === "flat") {
        if (!wrapped.has(index)) {
          // Keep the page's own drawing settings from leaking into ours.
          const start = ctx.register(ctx.contentStream([pushGraphicsState()]));
          const end = ctx.register(ctx.contentStream([popGraphicsState()]));
          page.node.wrapContentStreams(start, end);
          wrapped.add(index);
        }
        const name = page.node.newXObject(`FMAnnot${formCount++}`, form);
        page.pushOperators(pushGraphicsState(), drawObject(name), popGraphicsState());
      } else {
        addAnnotation(ctx, page, a, form, toPdf, box, font, labels);
      }
    }
  }

  const out = await doc.save();
  return { bytes: out, notes: [...notes] };
}

// ---------- What each annotation looks like ----------

type ToForm = (p: Point) => Point;
type Drawing = {
  /** Area it covers on the page, in page units (with line thickness). */
  box: Rect;
  multiply?: boolean;
  usesFont?: boolean;
  ops: (to: ToForm) => PDFOperator[];
};

const KAPPA = 0.5522847498;

function colorOps(hex: string, strokeToo = true): PDFOperator[] {
  const [r, g, b] = rgb01(hex);
  return strokeToo ? [setFillingRgbColor(r, g, b), setStrokingRgbColor(r, g, b)] : [setFillingRgbColor(r, g, b)];
}

function segment(to: ToForm, a: Point, b: Point): PDFOperator[] {
  const p = to(a), q = to(b);
  return [moveTo(p.x, p.y), lineTo(q.x, q.y)];
}

function rectPath(to: ToForm, r: Rect): PDFOperator[] {
  const p = to({ x: r.x, y: r.y + r.h });
  return [rectangle(p.x, p.y, r.w, r.h)];
}

function ellipsePath(to: ToForm, r: Rect): PDFOperator[] {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rx = r.w / 2, ry = r.h / 2;
  const kx = rx * KAPPA, ky = ry * KAPPA;
  const P = (x: number, y: number) => to({ x, y });
  const curve = (c1: Point, c2: Point, e: Point) => appendBezierCurve(c1.x, c1.y, c2.x, c2.y, e.x, e.y);
  const start = P(cx + rx, cy);
  return [
    moveTo(start.x, start.y),
    curve(P(cx + rx, cy + ky), P(cx + kx, cy + ry), P(cx, cy + ry)),
    curve(P(cx - kx, cy + ry), P(cx - rx, cy + ky), P(cx - rx, cy)),
    curve(P(cx - rx, cy - ky), P(cx - kx, cy - ry), P(cx, cy - ry)),
    curve(P(cx + kx, cy - ry), P(cx + rx, cy - ky), P(cx + rx, cy)),
    closePath(),
  ];
}

/** Characters the built-in PDF font can't show become "?". */
function safeText(font: PDFFont, text: string, notes: Set<SaveNote>): string {
  let out = "";
  for (const ch of text) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += "?";
      notes.add("unsupported-characters");
    }
  }
  return out;
}

function draw(a: Annotation, font: PDFFont | null, notes: Set<SaveNote>, labels: Label[]): Drawing | null {
  const hex = colorHex(a.kind, a.color, labels);
  const round = [setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round)];
  switch (a.kind) {
    case "highlight":
      return {
        box: union(a.rects),
        multiply: true,
        ops: (to) => [
          setGraphicsState("GS0"),
          ...colorOps(hex, false),
          ...a.rects.flatMap((r) => rectPath(to, r)),
          fill(),
        ],
      };
    case "underline":
    case "strike": {
      const kind = a.kind;
      return {
        box: union(a.rects),
        ops: (to) =>
          a.rects.flatMap((r) => {
            const { y, width } = markupLine(kind, r);
            return [...colorOps(hex), setLineWidth(width), ...segment(to, { x: r.x, y }, { x: r.x + r.w, y }), stroke()];
          }),
      };
    }
    case "sticky": {
      const icon = stickyIcon(a.at);
      const edge = edgeHex(a.color, labels);
      return {
        box: inflate(icon.box, 1),
        ops: (to) => [
          ...colorOps(hex, false),
          ...rectPath(to, icon.box),
          fill(),
          ...(() => {
            const [r, g, b] = rgb01(edge);
            return [setStrokingRgbColor(r, g, b), setLineWidth(1.2)];
          })(),
          ...rectPath(to, inflate(icon.box, -0.6)),
          stroke(),
          setLineWidth(1.4),
          ...round,
          ...icon.lines.flatMap(([p, q]) => segment(to, p, q)),
          stroke(),
        ],
      };
    }
    case "text": {
      if (!font) return null;
      const measure = (s: string, size: number) => font.widthOfTextAtSize(safeText(font, s, new Set()), size);
      const lines = wrapText(a.text, a.w, a.fontSize, measure);
      if (!a.text.trim()) return null;
      const box = { x: a.x, y: a.y, w: a.w, h: textBoxHeight(lines.length, a.fontSize) };
      return {
        box,
        usesFont: true,
        ops: (to) => {
          const ops: PDFOperator[] = [...colorOps(hex, false), beginText(), setFontAndSize("Helv", a.fontSize)];
          let prev: Point | null = null;
          lines.forEach((line, i) => {
            const p = to({ x: a.x, y: a.y + baselineOffset(i, a.fontSize) });
            ops.push(prev ? moveText(p.x - prev.x, p.y - prev.y) : moveText(p.x, p.y));
            prev = p;
            if (line) ops.push(showText(font.encodeText(safeText(font, line, notes))));
          });
          ops.push(endText());
          return ops;
        },
      };
    }
    case "ink":
      return {
        box: inflate(union(a.points.map((p) => ({ ...p, w: 0, h: 0 }))), a.width / 2),
        ops: (to) => {
          const ops: PDFOperator[] = [...colorOps(hex), setLineWidth(a.width), ...round];
          for (const s of smoothSteps(a.points)) {
            const p = to(s.p);
            if (s.op === "M") ops.push(moveTo(p.x, p.y));
            else if (s.op === "L") ops.push(lineTo(p.x, p.y));
            else {
              const c = to(s.c);
              ops.push(appendQuadraticCurve(c.x, c.y, p.x, p.y));
            }
          }
          ops.push(stroke());
          return ops;
        },
      };
    case "rect":
    case "ellipse": {
      const kind = a.kind;
      return {
        box: inflate(a.rect, a.width / 2),
        ops: (to) => [
          ...colorOps(hex),
          setLineWidth(a.width),
          setLineJoin(LineJoinStyle.Miter),
          ...(kind === "rect" ? rectPath(to, a.rect) : ellipsePath(to, a.rect)),
          stroke(),
        ],
      };
    }
    case "line":
    case "arrow": {
      const head = a.kind === "arrow" ? arrowHead(a.from, a.to, a.width) : null;
      const pts = [a.from, a.to, ...(head ?? [])];
      return {
        box: inflate(union(pts.map((p) => ({ ...p, w: 0, h: 0 }))), a.width),
        ops: (to) => [
          ...colorOps(hex),
          setLineWidth(a.width),
          ...round,
          ...segment(to, a.from, a.to),
          ...(head ? [...segment(to, head[0], a.to), lineTo(to(head[1]).x, to(head[1]).y)] : []),
          stroke(),
        ],
      };
    }
  }
}

// ---------- Real PDF annotations ----------

function pdfRectOf(toPdf: Matrix, r: Rect): number[] {
  const pts = [
    apply(toPdf, { x: r.x, y: r.y }),
    apply(toPdf, { x: r.x + r.w, y: r.y }),
    apply(toPdf, { x: r.x, y: r.y + r.h }),
    apply(toPdf, { x: r.x + r.w, y: r.y + r.h }),
  ];
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function quadPoints(toPdf: Matrix, rects: Rect[]): number[] {
  return rects.flatMap((r) => {
    const tl = apply(toPdf, { x: r.x, y: r.y });
    const tr = apply(toPdf, { x: r.x + r.w, y: r.y });
    const bl = apply(toPdf, { x: r.x, y: r.y + r.h });
    const br = apply(toPdf, { x: r.x + r.w, y: r.y + r.h });
    return [tl.x, tl.y, tr.x, tr.y, bl.x, bl.y, br.x, br.y];
  });
}

const SUBTYPE: Record<Annotation["kind"], string> = {
  highlight: "Highlight",
  underline: "Underline",
  strike: "StrikeOut",
  sticky: "Text",
  text: "FreeText",
  ink: "Ink",
  rect: "Square",
  ellipse: "Circle",
  line: "Line",
  arrow: "Line",
};

function addAnnotation(
  ctx: PDFContext,
  page: PDFPage,
  a: Annotation,
  appearance: PDFRef,
  toPdf: Matrix,
  box: Rect,
  font: PDFFont | null,
  labels: Label[],
) {
  const label = labelOf(a, labels);
  const [r, g, b] = rgb01(colorHex(a.kind, a.color, labels));
  const dict: Record<string, unknown> = {
    Type: "Annot",
    Subtype: SUBTYPE[a.kind],
    Rect: pdfRectOf(toPdf, box),
    C: [r, g, b],
    F: 4, // print it
    NM: PDFString.of(a.id),
    M: PDFString.fromDate(new Date(a.created)),
    CreationDate: PDFString.fromDate(new Date(a.created)),
    P: page.ref,
    AP: { N: appearance },
  };
  if (label) dict.Subj = PDFHexString.fromText(label);
  let note: string | undefined;

  switch (a.kind) {
    case "highlight":
    case "underline":
    case "strike":
      dict.QuadPoints = quadPoints(toPdf, a.rects);
      note = a.note;
      if (a.kind === "highlight") dict.CA = 1;
      break;
    case "sticky":
      dict.Name = "Comment";
      dict.Open = false;
      note = a.note;
      break;
    case "text": {
      const [tr, tg, tb] = rgb01(colorHex("text", a.color, labels));
      dict.Contents = PDFHexString.fromText(a.text);
      dict.DA = PDFString.of(`/Helv ${a.fontSize} Tf ${tr.toFixed(3)} ${tg.toFixed(3)} ${tb.toFixed(3)} rg`);
      if (font) dict.DR = { Font: { Helv: font.ref } };
      dict.BS = { W: 0 };
      delete dict.C; // no border or background
      break;
    }
    case "ink":
      dict.InkList = [a.points.flatMap((p) => {
        const q = apply(toPdf, p);
        return [q.x, q.y];
      })];
      dict.BS = { W: a.width, S: "S" };
      break;
    case "rect":
    case "ellipse":
      dict.BS = { W: a.width, S: "S" };
      break;
    case "line":
    case "arrow": {
      const p = apply(toPdf, a.from), q = apply(toPdf, a.to);
      dict.L = [p.x, p.y, q.x, q.y];
      dict.BS = { W: a.width, S: "S" };
      if (a.kind === "arrow") dict.LE = ["None", "OpenArrow"];
      break;
    }
  }

  if (note !== undefined && note !== "") dict.Contents = PDFHexString.fromText(note);
  const ref = ctx.register(ctx.obj(dict as Parameters<PDFContext["obj"]>[0] & object));
  page.node.addAnnot(ref);

  // A pop-up window for the note, as Acrobat makes for its own comments.
  if (dict.Contents && a.kind !== "text") {
    const anchor = apply(toPdf, { x: box.x + box.w, y: box.y });
    const popup = ctx.register(
      ctx.obj({
        Type: "Annot",
        Subtype: "Popup",
        Parent: ref,
        Rect: [anchor.x, anchor.y - 120, anchor.x + 180, anchor.y],
        Open: false,
        F: 28,
      }),
    );
    ctx.lookup(ref, PDFDict).set(PDFName.of("Popup"), popup);
    page.node.addAnnot(popup);
  }
}
