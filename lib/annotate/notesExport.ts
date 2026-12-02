/**
 * Turns a file's highlights and notes into a tidy summary, grouped by
 * colour label and page.
 *
 * `buildNotesSummary` gives plain data (no formatting), so other tools,
 * e.g. Combine's "GPT-ready" text file, can reuse it and format it their
 * own way. `notesToMarkdown` is how Annotate formats it for download.
 */
import { bounds, type Measure } from "./geometry";
import { labelFor, type Label } from "./labels";
import { isCustomColor, type Annotation, type DocInfo } from "./types";

export type NoteItemKind = "highlight" | "underline" | "strike" | "sticky" | "text";

export type NoteItem = {
  /** 1-based page number. */
  page: number;
  kind: NoteItemKind;
  /** The words that were marked (highlights/underlines/strikethroughs) or typed (text boxes). */
  quote?: string;
  /** The person's own note. */
  note?: string;
};

export type NoteGroup = {
  /** The label's id, or "other" for marks in a one-off custom colour (no label). */
  labelId: string;
  /** The label's name ("Important"), or "Other colours". */
  label: string;
  /** The label's highlight colour, "#rrggbb" (null for "other"). */
  color: string | null;
  items: NoteItem[];
};

export type NotesSummary = {
  version: 1;
  source: { name: string; kind: DocInfo["kind"]; pages: number };
  exportedAt: string;
  /** One group per colour label that has something in it, in legend order. */
  groups: NoteGroup[];
  /** Text typed straight onto the page (text boxes). */
  typed: NoteItem[];
  /** Marks with no words to export. */
  drawings: number;
  shapes: number;
};

export function buildNotesSummary(
  doc: DocInfo,
  annotations: Annotation[],
  labels: Label[],
  measure: Measure,
  now = new Date(),
): NotesSummary {
  // Reading order: by page, then top to bottom, then left to right.
  const sorted = annotations
    .map((a) => ({ a, box: bounds(a, measure) }))
    .sort((x, y) => x.a.page - y.a.page || x.box.y - y.box.y || x.box.x - y.box.x)
    .map((x) => x.a);

  // One group per label, in the order of the label bar (deleted labels last, if still used).
  const ordered = [...labels.filter((l) => !l.hidden), ...labels.filter((l) => l.hidden)];
  const groups: NoteGroup[] = [
    ...ordered.map((l) => ({ labelId: l.id, label: l.name, color: l.color as string | null, items: [] as NoteItem[] })),
    { labelId: "other", label: "Other colours", color: null, items: [] as NoteItem[] },
  ];
  const groupOf = (a: Annotation) => {
    const label = isCustomColor(a.color) ? null : labelFor(a, labels);
    return groups.find((g) => g.labelId === (label ? label.id : "other"));
  };
  const typed: NoteItem[] = [];
  let drawings = 0;
  let shapes = 0;

  for (const a of sorted) {
    const page = a.page + 1;
    switch (a.kind) {
      case "highlight":
      case "underline":
      case "strike": {
        const note = a.note?.trim();
        groupOf(a)?.items.push({ page, kind: a.kind, quote: a.text, ...(note ? { note } : {}) });
        break;
      }
      case "sticky": {
        const note = a.note.trim();
        if (note) groupOf(a)?.items.push({ page, kind: "sticky", note });
        break;
      }
      case "text":
        if (a.text.trim()) typed.push({ page, kind: "text", quote: a.text.trim() });
        break;
      case "ink":
        drawings++;
        break;
      default:
        shapes++;
    }
  }

  return {
    version: 1,
    source: { name: doc.name, kind: doc.kind, pages: doc.pages.length },
    exportedAt: now.toISOString(),
    groups: groups.filter((g) => g.items.length > 0),
    typed,
    drawings,
    shapes,
  };
}

export function countNotes(summary: NotesSummary): number {
  return summary.groups.reduce((n, g) => n + g.items.length, 0) + summary.typed.length;
}

const KIND_PREFIX: Record<NoteItemKind, string> = {
  highlight: "",
  underline: "(underlined) ",
  strike: "(crossed out) ",
  sticky: "",
  text: "",
};

/** Keeps quoted text on one line and stops it being read as Markdown formatting. */
function inline(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/([\\`*_[\]<>#|])/g, "\\$1");
}

/** Notes can have several lines; indent them so they stay with their bullet. */
function block(text: string, indent: string): string {
  return text
    .trim()
    .split(/\r?\n/)
    .map((line, i) => (i === 0 ? line : `${indent}${line}`))
    .join("\n");
}

function pageList(items: NoteItem[], render: (i: NoteItem) => string): string[] {
  const out: string[] = [];
  let page = -1;
  for (const item of items) {
    if (item.page !== page) {
      page = item.page;
      out.push("", `### Page ${page}`, "");
    }
    out.push(render(item));
  }
  return out;
}

export function notesToMarkdown(s: NotesSummary): string {
  const date = new Date(s.exportedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const total = countNotes(s);
  const lines: string[] = [
    `# Notes: ${inline(s.source.name)}`,
    "",
    `Exported from FileMaster on ${date} · ${total} ${total === 1 ? "item" : "items"} · ${s.source.pages} ${s.source.pages === 1 ? "page" : "pages"}`,
  ];

  for (const g of s.groups) {
    lines.push("", `## ${inline(g.label)}`);
    lines.push(
      ...pageList(g.items, (i) => {
        if (i.kind === "sticky") return `- Note: ${block(i.note ?? "", "  ")}`;
        const quote = `- ${KIND_PREFIX[i.kind]}“${inline(i.quote ?? "")}”`;
        return i.note ? `${quote}\n  - Note: ${block(i.note, "    ")}` : quote;
      }),
    );
  }

  if (s.typed.length) {
    lines.push("", "## Typed on the page");
    lines.push(...pageList(s.typed, (i) => `- ${block(i.quote ?? "", "  ")}`));
  }

  if (!s.groups.length && !s.typed.length) {
    lines.push("", "_No highlights or notes yet._");
  }

  const extras = [
    s.drawings ? `${s.drawings} ${s.drawings === 1 ? "drawing" : "drawings"}` : "",
    s.shapes ? `${s.shapes} ${s.shapes === 1 ? "shape" : "shapes"}` : "",
  ].filter(Boolean);
  if (extras.length) {
    lines.push("", `_Also on the pages: ${extras.join(" and ")}. Drawings and shapes aren't included in this summary._`);
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
}

/** Short label for a mark, for lists. */
export function describeKind(a: Annotation): string {
  return {
    highlight: "Highlight",
    underline: "Underline",
    strike: "Strikethrough",
    sticky: "Sticky note",
    text: "Text box",
    ink: "Drawing",
    rect: "Rectangle",
    ellipse: "Circle",
    arrow: "Arrow",
    line: "Line",
  }[a.kind];
}
