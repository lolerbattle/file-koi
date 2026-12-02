import { TEXT_FONT, type Measure } from "./geometry";

let ctx: CanvasRenderingContext2D | null = null;
const cache = new Map<string, number>();

/** Width of `text` in page units at `fontSize`, in the text box font (main thread only). */
export const measureText: Measure = (text, fontSize) => {
  const key = `${fontSize}|${text}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  ctx ??= document.createElement("canvas").getContext("2d");
  if (!ctx) return text.length * fontSize * 0.5;
  ctx.font = `${fontSize}px ${TEXT_FONT}`;
  const w = ctx.measureText(text).width;
  if (cache.size > 5000) cache.clear();
  cache.set(key, w);
  return w;
};
