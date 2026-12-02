/**
 * Thin wrapper around PDF.js (Mozilla's PDF viewer library). It's loaded
 * only when someone opens a PDF in Annotate, and reads the file in its own
 * background worker. Nothing is uploaded: the file's bytes are handed to
 * PDF.js in memory.
 */
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { PageInfo } from "./types";

type PdfJs = typeof import("pdfjs-dist");
export type TextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;

/** Where the fonts and decoders PDF.js needs for some files live (shipped with the app). */
const ASSETS = "/annotate/pdfjs/";

let pdfjsPromise: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist").then((pdfjs) => {
    // One reader worker for the whole visit, reused by every document.
    pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL("./pdfjs.worker.ts", import.meta.url), {
      type: "module",
    });
    return pdfjs;
  });
  return pdfjsPromise;
}

export type OpenPdfError = "locked" | "broken";

export class PdfOpenError extends Error {
  constructor(public reason: OpenPdfError) {
    super(reason);
  }
}

export async function openPdf(file: File): Promise<{ pdf: PDFDocumentProxy; pages: PageInfo[] }> {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({
    data,
    cMapUrl: `${ASSETS}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${ASSETS}standard_fonts/`,
    wasmUrl: `${ASSETS}wasm/`,
    iccUrl: `${ASSETS}iccs/`,
    enableXfa: false,
  });
  let pdf: PDFDocumentProxy;
  try {
    // With no password handler set, a locked file fails with a PasswordException.
    pdf = await task.promise;
  } catch (e) {
    void task.destroy().catch(() => {});
    const name = (e as { name?: string })?.name;
    throw new PdfOpenError(name === "PasswordException" ? "locked" : "broken");
  }

  try {
    const pages: PageInfo[] = await Promise.all(
      Array.from({ length: pdf.numPages }, async (_, i) => {
        const page = await pdf.getPage(i + 1);
        const v = page.getViewport({ scale: 1 });
        return {
          width: v.width,
          height: v.height,
          transform: v.transform as PageInfo["transform"],
        };
      }),
    );
    return { pdf, pages };
  } catch {
    void pdf.loadingTask.destroy();
    throw new PdfOpenError("broken");
  }
}

// ---------- Drawing pages, a couple at a time ----------

type Job = {
  priority: number;
  run: () => Promise<void>;
  cancelled: boolean;
};

const MAX_AT_ONCE = 2;
let running = 0;
const queue: Job[] = [];

function pump() {
  while (running < MAX_AT_ONCE && queue.length) {
    queue.sort((a, b) => a.priority - b.priority);
    const job = queue.shift()!;
    if (job.cancelled) continue;
    running++;
    job.run().finally(() => {
      running--;
      pump();
    });
  }
}

export type RenderHandle = { done: Promise<boolean>; cancel: () => void };

/**
 * Draws one page into `canvas` at `scale` (device pixels per page unit).
 * Lower `priority` numbers go first (visible pages before thumbnails).
 * `done` resolves true when drawn, false if cancelled or failed.
 */
export function renderPage(
  pdf: PDFDocumentProxy,
  index: number,
  canvas: HTMLCanvasElement,
  scale: number,
  priority: number,
): RenderHandle {
  let cancelTask: (() => void) | null = null;
  let resolveDone!: (ok: boolean) => void;
  const done = new Promise<boolean>((r) => (resolveDone = r));
  const job: Job = {
    priority,
    cancelled: false,
    run: async () => {
      if (job.cancelled) return resolveDone(false);
      try {
        const page = await pdf.getPage(index + 1);
        if (job.cancelled) return resolveDone(false);
        const viewport = page.getViewport({ scale });
        // Draw off to the side, then swap in, so the old picture stays until the new one is ready.
        const scratch = document.createElement("canvas");
        scratch.width = Math.max(1, Math.floor(viewport.width));
        scratch.height = Math.max(1, Math.floor(viewport.height));
        const task = page.render({ canvas: scratch, viewport });
        cancelTask = () => task.cancel();
        await task.promise;
        if (job.cancelled) return resolveDone(false);
        canvas.width = scratch.width;
        canvas.height = scratch.height;
        canvas.getContext("2d")?.drawImage(scratch, 0, 0);
        scratch.width = scratch.height = 0;
        resolveDone(true);
      } catch {
        resolveDone(false);
      }
    },
  };
  queue.push(job);
  pump();
  return {
    done,
    cancel: () => {
      job.cancelled = true;
      cancelTask?.();
    },
  };
}

// ---------- Text ----------

const textCache = new WeakMap<PDFDocumentProxy, Map<number, Promise<TextContent>>>();

export function getText(pdf: PDFDocumentProxy, index: number): Promise<TextContent> {
  let perDoc = textCache.get(pdf);
  if (!perDoc) textCache.set(pdf, (perDoc = new Map()));
  let p = perDoc.get(index);
  if (!p) {
    p = pdf.getPage(index + 1).then((page: PDFPageProxy) => page.getTextContent());
    perDoc.set(index, p);
  }
  return p;
}

/** Text items only (PDF.js also lists "marked content" markers, which aren't text). */
export function textItems(content: TextContent): { str: string; hasEOL: boolean }[] {
  return content.items.filter((i: object) => "str" in i) as {
    str: string;
    hasEOL: boolean;
  }[];
}

export function hasRealText(content: TextContent): boolean {
  return textItems(content).some((i) => i.str.trim().length > 0);
}

/** How many notes/markups were already in the file (links and form fields don't count). */
export async function countExistingAnnotations(pdf: PDFDocumentProxy, stillWanted: () => boolean): Promise<number> {
  const skip = new Set(["Link", "Widget", "Popup"]);
  let count = 0;
  for (let i = 1; i <= pdf.numPages && stillWanted(); i++) {
    const page = await pdf.getPage(i);
    const annots = await page.getAnnotations({ intent: "display" });
    count += annots.filter((a: { subtype?: string }) => a.subtype && !skip.has(a.subtype)).length;
  }
  return count;
}
