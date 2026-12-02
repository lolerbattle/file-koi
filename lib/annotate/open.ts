import { noteHasWork, takeLostWorkNote } from "@/lib/image/sessionStore";
import { rememberFile } from "./autosave";
import { ask } from "./client";
import { newId } from "./geometry";
import { countExistingAnnotations, openPdf, PdfOpenError } from "./pdfDocument";
import { clearWork, loadWork, type SavedWork } from "./persist";
import { annotateRuntime, annotateSession, closeDocument, MAX_ZOOM, MIN_ZOOM, type ZoomMode } from "./session";
import { IMAGE_PAGE_SIZE, isCustomColor, type Annotation, type DocInfo } from "./types";
import { DRAW_COLORS, MARKUP_COLORS } from "./colors";

export const OPEN_MESSAGES = {
  locked: "This PDF is locked with a password. Remove the password (for example in Acrobat or Preview), then open it again.",
  broken: "We couldn't open this file. It may be damaged, or not really the type its name says.",
  "too-big": "This picture is too big to annotate here (over 50 megapixels). Try a smaller copy.",
  "heic-failed": "We couldn't read this HEIC photo. Try saving it as a JPG first.",
  "out-of-memory": "Your browser ran out of memory opening this file. Try closing some tabs, or use a smaller file.",
} as const;

/** After a refresh when nothing could be saved (e.g. storage blocked in a private window). */
export const LOST_FILE_MESSAGE = "Your last file wasn't saved — open it again.";
/** Something was saved but couldn't be opened again. */
export const NOT_RESTORED_MESSAGE = "We couldn't bring back your last file — open it again.";

async function isPdf(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  return String.fromCharCode(...head).includes("%PDF-");
}

type Restore = { annotations: Annotation[]; currentPage: number; zoom: ZoomMode; saveId: string };

/** Opens a PDF or picture for annotating, replacing whatever was open. */
export async function openDocument(file: File, restore?: Restore): Promise<void> {
  closeDocument();
  const generation = annotateRuntime.generation;
  annotateSession.set((s) => ({ ...s, status: "opening", notice: null }));
  const stale = () => annotateRuntime.generation !== generation;

  try {
    let doc: DocInfo;
    if (await isPdf(file)) {
      const { pdf, pages } = await openPdf(file);
      if (stale()) return void pdf.loadingTask.destroy();
      annotateRuntime.pdf = pdf;
      doc = { kind: "pdf", name: file.name, size: file.size, pages };
    } else {
      const res = await ask({ type: "open-image", file });
      if (res.type === "error") throw new Error(res.reason);
      if (res.type !== "opened") throw new Error("broken");
      if (stale()) return void res.preview.close();
      annotateRuntime.picture = res.preview;
      const k = IMAGE_PAGE_SIZE / Math.max(res.width, res.height);
      doc = {
        kind: "image",
        name: file.name,
        size: file.size,
        pages: [{ width: res.width * k, height: res.height * k }],
        pixelWidth: res.width,
        pixelHeight: res.height,
      };
    }
    annotateRuntime.file = file;
    const pages = doc.pages.length;
    annotateSession.set((s) => ({
      ...s,
      status: "ready",
      doc,
      // Pictures never have selectable text.
      pageHasText: (doc.kind === "image" ? { 0: false } : {}) as Record<number, boolean>,
      zoom: restore ? restore.zoom : doc.kind === "image" ? "fit-page" : "fit-width",
      currentPage: restore ? Math.min(Math.max(0, restore.currentPage), pages - 1) : 0,
      annotations: restore ? restore.annotations.filter((a) => a.page < pages) : [],
      saveStatus: restore ? "saved" : "off",
    }));
    noteHasWork("annotate", true);

    if (restore) {
      annotateRuntime.saveId = restore.saveId;
    } else {
      const saveId = newId();
      annotateRuntime.saveId = saveId;
      void rememberFile(file, saveId);
    }

    // In the background: are there notes from another app already in this PDF?
    const pdf = annotateRuntime.pdf;
    if (pdf) {
      void countExistingAnnotations(pdf, () => !stale())
        .then((n) => {
          if (!stale() && n > 0) {
            annotateSession.set((s) => (s.doc ? { ...s, doc: { ...s.doc, existingAnnotations: n } } : s));
          }
        })
        .catch(() => {});
    }
  } catch (e) {
    if (stale()) return;
    if (restore) {
      // Don't keep trying to bring back something that can't be opened.
      void clearWork();
      closeDocument(NOT_RESTORED_MESSAGE);
      return;
    }
    const reason = e instanceof PdfOpenError ? e.reason : ((e as Error)?.message as keyof typeof OPEN_MESSAGES);
    closeDocument(OPEN_MESSAGES[reason] ?? OPEN_MESSAGES.broken);
  }
}

/**
 * On arriving at Annotate with nothing open: bring back the autosaved
 * file, if there is one. If it can't be brought back, show the upload
 * screen with a short message (never a blank viewer).
 */
export async function restoreSaved(): Promise<void> {
  if (annotateSession.get().status !== "empty") return;
  const hadWork = takeLostWorkNote("annotate");
  // Checking is quick, so the upload screen stays as it is unless there's something to bring back.
  const result = await loadWork();
  // The person may have opened something else meanwhile.
  if (annotateSession.get().status !== "empty" || annotateRuntime.file) return;

  if (result.status === "found") {
    const w = result.work;
    const file = new File([w.file], w.name, { type: w.type, lastModified: w.lastModified });
    await openDocument(file, {
      annotations: w.annotations.filter(isValidAnnotation),
      currentPage: Number.isInteger(w.currentPage) ? w.currentPage : 0,
      zoom: validZoom(w.zoom),
      saveId: w.sessionId,
    });
    return;
  }
  if (result.status === "broken") void clearWork();
  const notice =
    result.status === "broken" ? NOT_RESTORED_MESSAGE : hadWork ? LOST_FILE_MESSAGE : null;
  if (notice) annotateSession.set((s) => ({ ...s, notice }));
}

function validZoom(z: SavedWork["zoom"]): ZoomMode {
  if (z === "fit-width" || z === "fit-page") return z;
  return typeof z === "number" && z >= MIN_ZOOM && z <= MAX_ZOOM ? z : "fit-width";
}

const COLORS = new Set<string>([...MARKUP_COLORS, ...DRAW_COLORS]);
const num = (n: unknown) => typeof n === "number" && Number.isFinite(n);
const point = (p: unknown) => !!p && num((p as { x: unknown }).x) && num((p as { y: unknown }).y);
const rect = (r: unknown) => point(r) && num((r as { w: unknown }).w) && num((r as { h: unknown }).h);

/** Checks a saved mark is complete, so a damaged save can't break the page. */
export function isValidAnnotation(a: unknown): a is Annotation {
  if (!a || typeof a !== "object") return false;
  const x = a as Record<string, unknown>;
  if (typeof x.id !== "string" || !Number.isInteger(x.page) || (x.page as number) < 0) return false;
  // A built-in colour, an exact colour, or a label the person added ("lbl-…").
  if (typeof x.color !== "string" || !(COLORS.has(x.color) || isCustomColor(x.color) || /^lbl-[a-z0-9]+$/.test(x.color))) {
    return false;
  }
  switch (x.kind) {
    case "highlight":
    case "underline":
    case "strike":
      return Array.isArray(x.rects) && x.rects.length > 0 && x.rects.every(rect) && typeof x.text === "string" &&
        (x.note === undefined || typeof x.note === "string");
    case "sticky":
      return point(x.at) && typeof x.note === "string";
    case "text":
      return num(x.x) && num(x.y) && num(x.w) && typeof x.text === "string" && num(x.fontSize);
    case "ink":
      return Array.isArray(x.points) && x.points.length > 0 && x.points.every(point) && num(x.width);
    case "rect":
    case "ellipse":
      return rect(x.rect) && num(x.width);
    case "line":
    case "arrow":
      return point(x.from) && point(x.to) && num(x.width);
    default:
      return false;
  }
}
