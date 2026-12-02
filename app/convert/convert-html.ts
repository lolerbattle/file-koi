/**
 * Images ↔ HTML pages, in the browser.
 *
 * Image → HTML: a self-contained page showing the picture, with the
 * original file's bytes stored inside it (not re-compressed).
 *
 * HTML → image: the page is laid out 1280 px wide and drawn to a canvas.
 * The HTML comes from the user's file, so it's treated as untrusted: it's
 * parsed without running anything, scripts and embeds are stripped, it's
 * laid out in a sandboxed frame that can't run scripts or load anything
 * from outside the file, and it's drawn as an SVG image (which can't
 * either). Only what's inside the file shows: linked stylesheets, images
 * and fonts don't load, and pages built by JavaScript come out mostly empty.
 */

import {
  createWorkingCanvas,
  encodeCanvas,
  tooLargeForDevice,
  type ImageInfo,
} from "./convert-image";
import { ConversionError, FORMATS, type ImageOutputFormat } from "./formats";

export type HtmlInfo = { format: "html" };

/** Bigger pages risk crashing the tab while they're laid out and drawn. */
export const MAX_HTML_BYTES = 20 * 1024 * 1024;
export const HTML_TOO_LARGE =
  "This HTML file is over 20 MB, which is too large to turn into an image. Try a smaller page.";

/** Width pages are laid out at, like a laptop screen. */
const PAGE_WIDTH = 1280;
/** Height of the frame the page is laid out in (affects "100vh" and the like). */
const VIEWPORT_HEIGHT = 800;
/** Browsers can't make canvases much taller; longer pages are cut off. */
const MAX_PAGE_HEIGHT = 16_000;

const SNIFF_BYTES = 64 * 1024;

/**
 * Whether the file looks like an HTML page: text (no zero bytes) with HTML
 * tags near the start. HTML has no fixed signature, so this is a best guess.
 */
export async function inspectHtml(file: Blob): Promise<HtmlInfo | null> {
  const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  if (head.length === 0 || head.includes(0)) return null;
  const text = new TextDecoder("utf-8").decode(head);
  return /<\s*(!doctype\s+html|html|head|body|div|p|table|h[1-6]|img|style|title|section|main|article|span|a)[\s>/]/i.test(
    text,
  )
    ? { format: "html" }
    : null;
}

// ---------------------------------------------------------------- image → HTML

/** Read in pieces whose size is a multiple of 3, so base64 pieces join cleanly. */
const BASE64_PIECE = 3 * 256 * 1024;

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // In slices, as fromCharCode can't take millions of arguments at once.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export async function imageToHtml(file: File, info: ImageInfo): Promise<Blob> {
  const name = escapeHtml(file.name);
  const parts: BlobPart[] = [
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #f4f4f5; }
  img { display: block; max-width: 100%; height: auto; }
</style>
</head>
<body>
<img alt="${name}" src="data:${FORMATS[info.format].mime};base64,`,
  ];
  for (let start = 0; start < file.size; start += BASE64_PIECE) {
    const bytes = new Uint8Array(await file.slice(start, start + BASE64_PIECE).arrayBuffer());
    parts.push(toBase64(bytes));
  }
  parts.push(`">
</body>
</html>
`);
  return new Blob(parts, { type: "text/html" });
}

// ---------------------------------------------------------------- HTML → image

/** Elements that could run code, show other pages, or change how the page loads. */
const REMOVED =
  "script, iframe, frame, frameset, object, embed, applet, portal, link, base, meta[http-equiv]";

/** Everything outside the file is blocked; only data: URLs (inside it) load. */
const CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline' data:; font-src data:; media-src data:";

const UNREADABLE_PAGE = "We couldn't read this HTML file. It may be damaged.";
const CANT_DRAW =
  "Your browser can't turn web pages into images. Try a recent Chrome, Edge or Firefox.";

/** The file's text, in the character set its <meta charset> names (UTF-8 if none). */
async function readText(file: Blob): Promise<string> {
  const bytes = await file.arrayBuffer();
  const start = new TextDecoder("utf-8").decode(bytes.slice(0, 1024));
  const charset = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(start)?.[1];
  try {
    return new TextDecoder(charset ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes); // unknown charset name
  }
}

/** Parses the page without running it, and strips anything active. */
function cleanDocument(html: string): Document {
  // DOMParser documents never run scripts or load anything.
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll(REMOVED).forEach((el) => el.remove());
  for (const el of doc.querySelectorAll("*")) {
    for (const { name, value } of [...el.attributes]) {
      const lower = name.toLowerCase();
      if (lower.startsWith("on") || /^\s*javascript:/i.test(value)) el.removeAttribute(name);
    }
  }
  const csp = doc.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content = CSP;
  doc.head.prepend(csp);
  return doc;
}

/** Lays the page out in a hidden frame that can't run scripts. */
async function layOut(doc: Document): Promise<{ frame: HTMLIFrameElement; page: Document }> {
  const frame = document.createElement("iframe");
  // No "allow-scripts": nothing in the page can run. "allow-same-origin"
  // only lets this code read the laid-out page.
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  Object.assign(frame.style, {
    position: "fixed",
    left: "-100000px",
    top: "0",
    width: `${PAGE_WIDTH}px`,
    height: `${VIEWPORT_HEIGHT}px`,
    border: "0",
    visibility: "hidden",
  });
  // Keep standards mode if the page asked for it.
  frame.srcdoc = (doc.doctype ? "<!doctype html>" : "") + doc.documentElement.outerHTML;

  const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
  document.body.append(frame);
  try {
    await loaded;
    const page = frame.contentDocument;
    if (!page) throw new ConversionError(UNREADABLE_PAGE);
    await page.fonts?.ready;
    return { frame, page };
  } catch (err) {
    frame.remove();
    throw err;
  }
}

/** The colour behind the page, as browsers paint it: html's, else body's, else white. */
function pageBackground(page: Document): string {
  const view = page.defaultView;
  for (const el of [page.documentElement, page.body]) {
    const colour = el && view?.getComputedStyle(el).backgroundColor;
    if (colour && colour !== "transparent" && colour !== "rgba(0, 0, 0, 0)") return colour;
  }
  return "#ffffff";
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new ConversionError(CANT_DRAW));
    img.src = url;
  });
}

export async function htmlToImage(
  file: File,
  target: ImageOutputFormat,
  quality: number,
): Promise<{ blob: Blob; note: string | null }> {
  if (file.size > MAX_HTML_BYTES) throw new ConversionError(HTML_TOO_LARGE);
  const doc = cleanDocument(await readText(file));
  const { frame, page } = await layOut(doc);
  try {
    const root = page.documentElement;
    const fullHeight = Math.max(root.scrollHeight, page.body?.scrollHeight ?? 0, 1);
    const height = Math.min(fullHeight, MAX_PAGE_HEIGHT);
    const background = pageBackground(page);

    // Drawn as an SVG image holding the page. The frame's size is fixed on
    // the page itself, as the SVG has no window for it to fill.
    root.style.width = `${PAGE_WIDTH}px`;
    root.style.minHeight = `${height}px`;
    const xhtml = new XMLSerializer().serializeToString(root);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_WIDTH}" height="${height}">` +
      `<foreignObject x="0" y="0" width="100%" height="100%">${xhtml}</foreignObject></svg>`;
    const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);

    const surface = createWorkingCanvas(PAGE_WIDTH, height);
    if (!surface) throw tooLargeForDevice(PAGE_WIDTH, height);
    const { canvas, ctx } = surface;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, PAGE_WIDTH, height);
    ctx.drawImage(img, 0, 0);

    let blob: Blob;
    try {
      blob = await encodeCanvas(canvas, target, quality);
    } catch (err) {
      // Some browsers won't let a drawn web page be saved ("tainted" canvas).
      if (err instanceof DOMException && err.name === "SecurityError") {
        throw new ConversionError(CANT_DRAW);
      }
      throw err;
    } finally {
      canvas.width = 0; // free the memory now, not whenever it's collected
    }
    const note =
      fullHeight > MAX_PAGE_HEIGHT
        ? `cut off at ${MAX_PAGE_HEIGHT.toLocaleString()} px tall`
        : null;
    return { blob, note };
  } finally {
    frame.remove();
  }
}
