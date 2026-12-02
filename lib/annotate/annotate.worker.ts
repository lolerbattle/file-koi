/// <reference lib="webworker" />
/**
 * Annotate's background worker: opens pictures (including iPhone HEIC
 * photos) and does the heavy lifting when saving, so the page never
 * freezes. Everything stays on the device.
 */
import { savePdf, ProtectedPdfError } from "./export/pdf";
import { drawAnnotations } from "./export/canvas";
import type { WorkerFailure, WorkerRequest, WorkerResponse } from "./exportTypes";
import { MAX_IMAGE_PIXELS } from "./types";

/** Pictures are shown at most this big on screen (saving uses the full size). */
const PREVIEW_MAX_SIDE = 4096;

class Fail extends Error {
  constructor(public reason: WorkerFailure) {
    super(reason);
  }
}

function post(msg: WorkerResponse, transfer: Transferable[] = []) {
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(msg, transfer);
}

async function decode(file: File): Promise<ImageBitmap> {
  try {
    // Applies the phone's rotation flag, so photos are the right way up.
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // Most browsers can't read HEIC themselves.
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const isHeic = String.fromCharCode(...head.slice(4, 8)) === "ftyp";
  if (!isHeic) throw new Fail("broken");
  try {
    const { heicTo } = await import("heic-to/next");
    return await heicTo({ blob: file, type: "bitmap" });
  } catch {
    throw new Fail("heic-failed");
  }
}

async function openImage(id: number, file: File) {
  const full = await decode(file);
  const { width, height } = full;
  if (width * height > MAX_IMAGE_PIXELS) {
    full.close();
    throw new Fail("too-big");
  }
  const k = Math.min(1, PREVIEW_MAX_SIDE / Math.max(width, height));
  let preview = full;
  if (k < 1) {
    preview = await createImageBitmap(full, {
      resizeWidth: Math.round(width * k),
      resizeHeight: Math.round(height * k),
      resizeQuality: "high",
    });
    full.close();
  }
  post({ type: "opened", id, preview, width, height }, [preview]);
}

async function saveImage(msg: Extract<WorkerRequest, { type: "save-image" }>) {
  const full = await decode(msg.file);
  const { width, height } = full;
  let canvas: OffscreenCanvas;
  try {
    canvas = new OffscreenCanvas(width, height);
  } catch {
    full.close();
    throw new Fail("out-of-memory");
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Fail("out-of-memory");
  if (msg.format === "jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(full, 0, 0);
  full.close();
  ctx.scale(width / msg.page.width, height / msg.page.height);
  drawAnnotations(ctx, msg.annotations, msg.labels);
  const blob = await canvas.convertToBlob({
    type: msg.format === "png" ? "image/png" : "image/jpeg",
    quality: 0.92,
  });
  post({ type: "saved", id: msg.id, blob, notes: [] });
}

async function savePdfFile(msg: Extract<WorkerRequest, { type: "save-pdf" }>) {
  try {
    const { bytes, notes } = await savePdf(await msg.file.arrayBuffer(), msg.pages, msg.annotations, msg.mode, msg.labels);
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
    post({ type: "saved", id: msg.id, blob, notes });
  } catch (e) {
    if (e instanceof ProtectedPdfError) throw new Fail("protected");
    if (e instanceof RangeError) throw new Fail("out-of-memory");
    throw new Fail("broken");
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === "open-image") await openImage(msg.id, msg.file);
    else if (msg.type === "save-image") await saveImage(msg);
    else await savePdfFile(msg);
  } catch (e) {
    const reason: WorkerFailure =
      e instanceof Fail ? e.reason : e instanceof RangeError ? "out-of-memory" : "broken";
    post({ type: "error", id: msg.id, reason });
  }
};
