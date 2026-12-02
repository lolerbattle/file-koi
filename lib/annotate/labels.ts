/**
 * Colour labels: what each highlight colour means ("Important",
 * "Definition", ...). The person can add, rename, recolour and delete
 * them. Highlights, underlines, strikethroughs and sticky notes point to
 * a label by its id, so changing a label's colour or name updates every
 * mark that uses it.
 *
 * Labels are shared by every file on this device. A deleted label is kept
 * but hidden, so undoing a deletion (or old saved work) still shows the
 * right name and colour.
 */
import { isCustomColor, type Annotation, type CustomColor, type LabelId } from "./types";

export type Label = {
  id: LabelId;
  name: string;
  /** The highlighter colour, "#rrggbb". */
  color: CustomColor;
  /** Deleted by the person: not offered any more, but still known. */
  hidden?: boolean;
};

export const DEFAULT_LABELS: Label[] = [
  // The first four ids match the colour names older saves used.
  { id: "yellow", name: "Important", color: "#fde047" },
  { id: "green", name: "Definition", color: "#86efac" },
  { id: "pink", name: "Question", color: "#f9a8d4" },
  { id: "blue", name: "Example", color: "#93c5fd" },
];

export const MAX_LABEL_LENGTH = 20;

/** Colours that work well as highlights: black text stays easy to read on them. */
export const LABEL_PRESETS: { hex: CustomColor; name: string }[] = [
  { hex: "#fde047", name: "Yellow" },
  { hex: "#86efac", name: "Green" },
  { hex: "#f9a8d4", name: "Pink" },
  { hex: "#93c5fd", name: "Blue" },
  { hex: "#fdba74", name: "Orange" },
  { hex: "#d8b4fe", name: "Purple" },
  { hex: "#5eead4", name: "Teal" },
  { hex: "#fca5a5", name: "Red" },
  { hex: "#bef264", name: "Lime" },
  { hex: "#d4d4d8", name: "Grey" },
];

/** Marks that belong to a label. */
export function usesLabels(kind: Annotation["kind"]): boolean {
  return kind === "highlight" || kind === "underline" || kind === "strike" || kind === "sticky";
}

export function visibleLabels(labels: Label[]): Label[] {
  return labels.filter((l) => !l.hidden);
}

export function findLabel(labels: Label[], id: string): Label | undefined {
  return labels.find((l) => l.id === id);
}

/** The label a mark belongs to (null for drawings, and for marks in a one-off custom colour). */
export function labelFor(a: Annotation, labels: Label[]): Label | null {
  if (!usesLabels(a.kind) || isCustomColor(a.color)) return null;
  return findLabel(labels, a.color) ?? null;
}

export function labelOf(a: Annotation, labels: Label[]): string | null {
  return labelFor(a, labels)?.name ?? null;
}

export function newLabelId(): LabelId {
  return `lbl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** Tidies a typed label name (single spaces, trimmed, not too long). */
export function cleanName(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_LENGTH);
}

/** Why a name can't be used, or null if it's fine. */
export function nameProblem(name: string, labels: Label[], exceptId?: string): string | null {
  const clean = cleanName(name);
  if (!clean) return "Give the label a name.";
  const taken = visibleLabels(labels).some((l) => l.id !== exceptId && l.name.toLowerCase() === clean.toLowerCase());
  return taken ? "There's already a label with that name." : null;
}

// ---------- Colour helpers ----------

function channels(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): CustomColor {
  const h = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

/** How light a colour looks, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = channels(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function mix(hex: string, withHex: string, t: number): CustomColor {
  const a = channels(hex), b = channels(withHex);
  return toHex(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
}

/**
 * The colour to paint a highlight with. Highlights are blended with the
 * page (like a highlighter pen), and dark picks are lightened just enough
 * that black text on top stays readable.
 */
export function highlightFill(hex: string): CustomColor {
  const MIN = 0.45;
  if (luminance(hex) >= MIN) return hex.toLowerCase() as CustomColor;
  let lo = 0, hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (luminance(mix(hex, "#ffffff", mid)) >= MIN) hi = mid;
    else lo = mid;
  }
  return mix(hex, "#ffffff", hi);
}

/** A deeper version of a highlight colour, for underlines, strikethroughs and sticky-note borders. */
export function inkFor(hex: string): CustomColor {
  const [r, g, b] = channels(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  // Same hue, darker and a little richer.
  const L = Math.min(l, 0.38);
  const S = s < 0.08 ? s : Math.max(s, 0.65);
  const C = (1 - Math.abs(2 * L - 1)) * S;
  const X = C * (1 - Math.abs((h % 2) - 1));
  const m = L - C / 2;
  const hi = Math.floor(((h % 6) + 6) % 6);
  const [rr, gg, bb] = [
    [C, X, 0], [X, C, 0], [0, C, X], [0, X, C], [X, 0, C], [C, 0, X],
  ][hi];
  return toHex((rr + m) * 255, (gg + m) * 255, (bb + m) * 255);
}

/** A rough "how different do these look" score (0 = identical). */
function distance(a: string, b: string): number {
  const [r1, g1, b1] = channels(a), [r2, g2, b2] = channels(b);
  const rm = (r1 + r2) / 2;
  const dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

/** Another label whose colour is easy to confuse with `hex`, if any. */
export function similarLabel(hex: string, labels: Label[], exceptId?: string): Label | null {
  const fill = highlightFill(hex);
  return (
    visibleLabels(labels).find((l) => l.id !== exceptId && distance(highlightFill(l.color), fill) < 60) ?? null
  );
}

/** A preset colour that no label uses yet (or the least similar one). */
export function freeColor(labels: Label[]): CustomColor {
  const used = visibleLabels(labels).map((l) => l.color);
  const score = (hex: string) => Math.min(Infinity, ...used.map((u) => distance(u, hex)));
  return [...LABEL_PRESETS].sort((a, b) => score(b.hex) - score(a.hex))[0].hex;
}

// ---------- Saved data ----------

/**
 * Reads labels saved on this device. Understands the older format (a
 * name per colour) and falls back to the defaults if anything is wrong.
 */
export function readLabels(saved: unknown): Label[] {
  if (Array.isArray(saved)) {
    const seen = new Set<string>();
    const out: Label[] = [];
    for (const item of saved) {
      if (!item || typeof item !== "object") continue;
      const { id, name, color, hidden } = item as Record<string, unknown>;
      if (typeof id !== "string" || seen.has(id) || !/^(yellow|green|pink|blue|lbl-[a-z0-9]+)$/.test(id)) continue;
      if (typeof color !== "string" || !isCustomColor(color)) continue;
      const clean = typeof name === "string" ? cleanName(name) : "";
      if (!clean) continue;
      seen.add(id);
      out.push({ id: id as LabelId, name: clean, color: color.toLowerCase() as CustomColor, ...(hidden === true ? { hidden: true } : {}) });
    }
    return visibleLabels(out).length ? out : DEFAULT_LABELS;
  }
  if (saved && typeof saved === "object") {
    // Older saves: { yellow: "Important", green: "Definition", ... }
    return DEFAULT_LABELS.map((l) => {
      const v = (saved as Record<string, unknown>)[l.id];
      const clean = typeof v === "string" ? cleanName(v) : "";
      return clean ? { ...l, name: clean } : l;
    });
  }
  return DEFAULT_LABELS;
}

/**
 * The labels to show in the bar: every label that isn't deleted, plus any
 * deleted one that marks still use (e.g. after undoing its deletion).
 */
export function shownLabels(labels: Label[], annotations: Annotation[]): Label[] {
  const used = new Set<string>(annotations.filter((a) => usesLabels(a.kind)).map((a) => a.color));
  return labels.filter((l) => !l.hidden || used.has(l.id));
}
