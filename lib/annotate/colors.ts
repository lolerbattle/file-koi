import { findLabel, highlightFill, inkFor, usesLabels, type Label } from "./labels";
import { isCustomColor, type AnnotationKind, type ColorId, type CustomColor, type NamedColor } from "./types";

/** The colour names older saves used for highlights (now the ids of the four built-in labels). */
export const MARKUP_COLORS: NamedColor[] = ["yellow", "green", "pink", "blue"];

/** Colours for the pen, shapes and text boxes. */
export const DRAW_COLORS: NamedColor[] = ["red", "blue", "black", "green", "orange", "purple"];

export const COLOR_NAMES: Record<NamedColor, string> = {
  yellow: "Yellow",
  green: "Green",
  pink: "Pink",
  blue: "Blue",
  red: "Red",
  black: "Black",
  orange: "Orange",
  purple: "Purple",
};

/** Strong colours, for lines and text. */
const STRONG: Record<NamedColor, string> = {
  yellow: "#ca8a04",
  green: "#16a34a",
  pink: "#db2777",
  blue: "#2563eb",
  red: "#dc2626",
  black: "#18181b",
  orange: "#ea580c",
  purple: "#7c3aed",
};

/** Extra highlighter-style colours offered under "More colours". */
export const MORE_SOFT: { hex: CustomColor; name: string }[] = [
  { hex: "#fef08a", name: "Lemon" },
  { hex: "#fcd34d", name: "Amber" },
  { hex: "#fdba74", name: "Orange" },
  { hex: "#fca5a5", name: "Salmon" },
  { hex: "#fda4af", name: "Rose" },
  { hex: "#f0abfc", name: "Orchid" },
  { hex: "#d8b4fe", name: "Lavender" },
  { hex: "#a5b4fc", name: "Periwinkle" },
  { hex: "#7dd3fc", name: "Sky" },
  { hex: "#67e8f9", name: "Aqua" },
  { hex: "#5eead4", name: "Teal" },
  { hex: "#a7f3d0", name: "Mint" },
  { hex: "#bef264", name: "Lime" },
  { hex: "#d6d3d1", name: "Stone" },
  { hex: "#d4d4d8", name: "Grey" },
  { hex: "#e7c9a9", name: "Sand" },
];

/** Extra strong colours (pen, shapes, text, underline) offered under "More colours". */
export const MORE_STRONG: { hex: CustomColor; name: string }[] = [
  { hex: "#b91c1c", name: "Dark red" },
  { hex: "#e11d48", name: "Rose" },
  { hex: "#db2777", name: "Pink" },
  { hex: "#c026d3", name: "Magenta" },
  { hex: "#4f46e5", name: "Indigo" },
  { hex: "#1e3a8a", name: "Navy" },
  { hex: "#0284c7", name: "Sky blue" },
  { hex: "#0891b2", name: "Cyan" },
  { hex: "#0d9488", name: "Teal" },
  { hex: "#65a30d", name: "Lime" },
  { hex: "#166534", name: "Forest" },
  { hex: "#ca8a04", name: "Mustard" },
  { hex: "#92400e", name: "Brown" },
  { hex: "#71717a", name: "Grey" },
  { hex: "#3f3f46", name: "Charcoal" },
  { hex: "#ffffff", name: "White" },
];

/** A readable name for a pen/shape colour ("Red", "Navy", or "Custom colour #12AB34"). */
export function colorName(c: ColorId): string {
  if (isCustomColor(c)) {
    const preset = [...MORE_SOFT, ...MORE_STRONG].find((p) => p.hex.toLowerCase() === c.toLowerCase());
    return preset ? preset.name : `Custom colour ${c.toUpperCase()}`;
  }
  return c in COLOR_NAMES ? COLOR_NAMES[c as NamedColor] : "Colour";
}

/** Used if a mark points to a label that no longer exists at all. */
const MISSING = "#d4d4d8";

/**
 * The base colour of a mark: its label's colour for text marks and sticky
 * notes, or its own colour for drawings.
 */
function baseHex(kind: AnnotationKind, color: ColorId, labels: Label[]): { hex: string; named?: NamedColor } {
  if (isCustomColor(color)) return { hex: color };
  if (usesLabels(kind)) return { hex: findLabel(labels, color)?.color ?? MISSING };
  return { hex: STRONG[color as NamedColor] ?? MISSING, named: color as NamedColor };
}

/**
 * The colour an annotation is actually drawn in.
 * - Highlights and sticky notes: the (readable) highlighter colour.
 * - Underlines and strikethroughs: a deeper version, so the line shows.
 * - Pen, shapes and text: exactly their colour.
 */
export function colorHex(kind: AnnotationKind, color: ColorId, labels: Label[]): string {
  const { hex, named } = baseHex(kind, color, labels);
  if (named) return STRONG[named] ?? hex;
  if (kind === "highlight" || kind === "sticky") return highlightFill(hex);
  if (kind === "underline" || kind === "strike") return inkFor(hex);
  return hex;
}

/** The border of a sticky note: a darker version of its colour. */
export function edgeHex(color: ColorId, labels: Label[]): string {
  return inkFor(baseHex("sticky", color, labels).hex);
}

/** The swatch for a pen/shape colour choice in the toolbar. */
export function swatchHex(color: ColorId): string {
  if (isCustomColor(color)) return color;
  return STRONG[color as NamedColor] ?? MISSING;
}

/** "#rrggbb" to 0..1 channels (for PDF colours). */
export function rgb01(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
