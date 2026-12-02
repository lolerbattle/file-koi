import type { Tool } from "@/lib/annotate/types";

export type ToolInfo = { tool: Tool; label: string; key: string; hint: string };

/** Toolbar order, names, shortcut keys and the one-line help for each tool. */
export const TOOL_GROUPS: ToolInfo[][] = [
  [{ tool: "select", label: "Select", key: "V", hint: "Click a mark to move, resize, recolour or delete it" }],
  [
    { tool: "highlight", label: "Highlight", key: "H", hint: "Select text to highlight it" },
    { tool: "underline", label: "Underline", key: "U", hint: "Select text to underline it" },
    { tool: "strike", label: "Strikethrough", key: "K", hint: "Select text to cross it out" },
    { tool: "note-highlight", label: "Highlight + note", key: "M", hint: "Select text, then write a note about it" },
  ],
  [
    { tool: "sticky", label: "Sticky note", key: "N", hint: "Click anywhere on the page to add a note" },
    { tool: "text", label: "Text box", key: "T", hint: "Click on the page and start typing" },
  ],
  [
    { tool: "pen", label: "Pen", key: "P", hint: "Draw freehand" },
    { tool: "eraser", label: "Eraser", key: "E", hint: "Rub out pen strokes" },
  ],
  [
    { tool: "rect", label: "Rectangle", key: "R", hint: "Drag to draw a box (hold Shift for a square)" },
    { tool: "ellipse", label: "Circle", key: "O", hint: "Drag to draw a circle or oval (hold Shift for a circle)" },
    { tool: "arrow", label: "Arrow", key: "A", hint: "Drag to draw an arrow (hold Shift for straight angles)" },
    { tool: "line", label: "Line", key: "L", hint: "Drag to draw a line (hold Shift for straight angles)" },
  ],
];

export const ALL_TOOLS = TOOL_GROUPS.flat();

export const TOOL_BY_KEY: Record<string, Tool> = Object.fromEntries(
  ALL_TOOLS.map((t) => [t.key.toLowerCase(), t.tool]),
);

export const OTHER_SHORTCUTS: [string, string][] = [
  ["Ctrl + Z", "Undo"],
  ["Ctrl + Shift + Z or Ctrl + Y", "Redo"],
  ["Delete", "Delete the selected mark"],
  ["Arrow keys", "Nudge the selected mark (hold Shift to move further)"],
  ["Esc", "Stop editing / back to Select"],
  ["Ctrl + F", "Search the document"],
  ["Ctrl + plus / minus", "Zoom in / out (or Ctrl + scroll, or pinch)"],
  ["Ctrl + 0", "Fit to width"],
  ["?", "Show this list"],
];
