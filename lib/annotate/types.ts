/**
 * The annotation model. Everything is stored in "page units": the page as
 * it's shown at 100% zoom, origin top-left, y pointing down. For PDFs one
 * unit is one PDF point (1/72 inch) on the page as displayed (after any
 * page rotation). For pictures, the longer side is IMAGE_PAGE_SIZE units.
 * Keeping everything in page units means zoom never changes the data, and
 * it turns straight into real PDF annotations when saving.
 */

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

/** The built-in colours (the four highlight colours have labels). */
export type NamedColor = "yellow" | "green" | "pink" | "blue" | "red" | "black" | "orange" | "purple";
/** Any other colour the person picks, as "#rrggbb". */
export type CustomColor = `#${string}`;
/**
 * A colour label (see labels.ts). Highlights, underlines, strikethroughs
 * and sticky notes store one of these, so they follow the label's colour.
 * The first four match the colour names older saves used.
 */
export type LabelId = "yellow" | "green" | "pink" | "blue" | `lbl-${string}`;
/**
 * What a mark's colour is: a label (text marks and sticky notes), a
 * built-in colour (pen, shapes, text), or a colour picked exactly.
 */
export type ColorId = NamedColor | CustomColor | LabelId;

export function isCustomColor(c: string): c is CustomColor {
  return /^#[0-9a-f]{6}$/i.test(c);
}

type Base = {
  id: string;
  /** 0-based page index. */
  page: number;
  color: ColorId;
  /** When it was made (ms since 1970). */
  created: number;
};

/** Highlight, underline or strikethrough over selected text. */
export type TextMarkup = Base & {
  kind: "highlight" | "underline" | "strike";
  /** One box per line of selected text. */
  rects: Rect[];
  /** The text that was selected (for the notes panel and export). */
  text: string;
  /** A written note attached to it. Undefined means "no note". */
  note?: string;
};

/** A sticky note pinned to a spot on the page. */
export type Sticky = Base & { kind: "sticky"; at: Point; note: string };

/** Text typed straight onto the page. */
export type TextBox = Base & {
  kind: "text";
  /** Top-left corner and wrapping width. The height follows the text. */
  x: number;
  y: number;
  w: number;
  text: string;
  fontSize: number;
};

/** One freehand pen stroke. */
export type Ink = Base & { kind: "ink"; points: Point[]; width: number };

export type Box = Base & { kind: "rect" | "ellipse"; rect: Rect; width: number };

export type Segment = Base & { kind: "line" | "arrow"; from: Point; to: Point; width: number };

export type Annotation = TextMarkup | Sticky | TextBox | Ink | Box | Segment;
export type AnnotationKind = Annotation["kind"];

export type Tool =
  | "select"
  | "highlight"
  | "underline"
  | "strike"
  | "note-highlight"
  | "sticky"
  | "text"
  | "pen"
  | "eraser"
  | "rect"
  | "ellipse"
  | "arrow"
  | "line";

/** Tools that need real text on the page. */
export const TEXT_TOOLS: ReadonlySet<Tool> = new Set(["highlight", "underline", "strike", "note-highlight"]);

/** One page's size in page units, plus how to get back to PDF coordinates. */
export type PageInfo = {
  width: number;
  height: number;
  /**
   * PDF only: the transform from PDF user space to page units (pdf.js's
   * viewport transform at 100%). Saving inverts it.
   */
  transform?: [number, number, number, number, number, number];
};

export type DocKind = "pdf" | "image";

export type DocInfo = {
  kind: DocKind;
  name: string;
  size: number;
  pages: PageInfo[];
  /** Pictures only: the full size in pixels. */
  pixelWidth?: number;
  pixelHeight?: number;
  /** PDF only: annotations that were already in the file (e.g. from Acrobat). */
  existingAnnotations?: number;
};

/** The longer side of a picture, in page units (about an A4 page's height). */
export const IMAGE_PAGE_SIZE = 1100;

/** Biggest picture we'll open (it has to fit in memory when saving). */
export const MAX_IMAGE_PIXELS = 50_000_000;
