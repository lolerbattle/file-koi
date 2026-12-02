/**
 * Web Worker for Crop & rotate: opens the full-size picture once, hands
 * the page a lighter preview for editing, and makes the final picture
 * from the full-size original so nothing loses sharpness.
 */
import type { Bytes } from "../bytes";
import { MAX_PIXELS } from "../compressTypes";
import { copyableJpegExif, insertJpegExif } from "../metadata";
import { MIME, SNIFF_BYTES, sniffImage, type SourceKind } from "../sniff";
import { applyTransform } from "./geometry";
import type { CropErrorCode, CropNote, CropRequest, CropResponse } from "./types";

const PREVIEW_MAX_SIDE = 2560;
const EXT = { jpeg: "jpg", png: "png", webp: "webp" } as const;

let full: ImageBitmap | null = null;
let fullKind: SourceKind = "jpeg";
let originalFile: File | null = null;

class CropError extends Error {
  constructor(public code: CropErrorCode) {
    super(code);
  }
}

const post = (msg: CropResponse, transfer: Transferable[] = []) => self.postMessage(msg, { transfer });

self.onmessage = async (event: MessageEvent<CropRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === "open") await open(msg.file);
    else await render(msg);
  } catch (err) {
    const code =
      err instanceof CropError
        ? err.code
        : err instanceof RangeError || /memory|allocat/i.test(String(err))
          ? "out-of-memory"
          : "broken";
    post({ type: "error", error: code });
  }
};

async function open(file: File) {
  full?.close();
  full = null;
  const head: Bytes = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const sniffed = sniffImage(head);
  if (!sniffed) throw new CropError("not-image");
  if (sniffed.width && sniffed.height && sniffed.width * sniffed.height > MAX_PIXELS) {
    throw new CropError("too-big");
  }

  const bitmap = await decode(file, sniffed.kind);
  if (bitmap.width * bitmap.height > MAX_PIXELS) {
    bitmap.close();
    throw new CropError("too-big");
  }
  full = bitmap;
  fullKind = sniffed.kind;
  originalFile = file;

  const scale = Math.min(1, PREVIEW_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const pw = Math.max(1, Math.round(bitmap.width * scale));
  const ph = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(pw, ph);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new CropError("out-of-memory");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, pw, ph);
  const hasAlpha =
    sniffed.kind !== "jpeg" && sniffed.kind !== "heic" && seeThrough(ctx.getImageData(0, 0, pw, ph).data);
  const preview = canvas.transferToImageBitmap();

  post({ type: "opened", preview, width: bitmap.width, height: bitmap.height, hasAlpha }, [preview]);
}

async function decode(file: File, kind: SourceKind): Promise<ImageBitmap> {
  try {
    // Applies the phone's rotation flag, so photos are the right way up.
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    if (kind !== "heic") throw new CropError("broken");
  }
  try {
    const { heicTo } = await import("heic-to/next");
    return await heicTo({ blob: file, type: "bitmap" });
  } catch {
    throw new CropError("heic-failed");
  }
}

async function render(msg: Extract<CropRequest, { type: "render" }>) {
  if (!full || !originalFile) throw new CropError("broken");
  const notes: CropNote[] = [];
  const { transform: t, rect, outWidth, outHeight } = msg;
  if (outWidth * outHeight > MAX_PIXELS) throw new CropError("too-big");

  let target: "jpeg" | "png" | "webp";
  if (msg.format === "original") {
    target = fullKind === "heic" ? "jpeg" : fullKind;
    if (fullKind === "heic") notes.push("heic-to-jpeg");
  } else {
    target = msg.format;
  }
  if (target === "webp" && !(await canMakeWebp())) {
    target = "png"; // PNG keeps transparency and full quality, like WebP would
    notes.push("webp-unsupported");
  }

  const canvas = new OffscreenCanvas(outWidth, outHeight);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new CropError("out-of-memory");

  if (target === "jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outWidth, outHeight);
  }

  // A plain crop (no tilt, no resize) copies pixels exactly: no smoothing,
  // so it's every bit as sharp as the original.
  const resized = outWidth !== rect.w || outHeight !== rect.h;
  const exact = !t.angle && !resized;
  ctx.imageSmoothingEnabled = !exact;
  ctx.imageSmoothingQuality = "high";
  ctx.scale(outWidth / rect.w, outHeight / rect.h);
  ctx.translate(-rect.x, -rect.y);
  applyTransform(ctx, t, full.width, full.height);
  ctx.drawImage(full, 0, 0);

  let blob = await canvas.convertToBlob({ type: MIME[target], quality: 0.95 });

  if (target === "jpeg" && fullKind !== "jpeg" && fullKind !== "heic") {
    // Only mention it when the original could actually be see-through.
    const probe = new OffscreenCanvas(64, 64).getContext("2d");
    if (probe) {
      probe.drawImage(full, 0, 0, 64, 64);
      if (seeThrough(probe.getImageData(0, 0, 64, 64).data)) notes.push("transparency-filled");
    }
  }

  if (!msg.stripMetadata) {
    // Saving through a canvas always drops hidden info. Copy it back where we can.
    if (fullKind === "jpeg" && target === "jpeg") {
      const original: Bytes = new Uint8Array(await originalFile.arrayBuffer());
      const exif = copyableJpegExif(original);
      if (exif) {
        const bytes: Bytes = new Uint8Array(await blob.arrayBuffer());
        blob = new Blob([insertJpegExif(bytes, exif)], { type: MIME.jpeg });
      }
    } else {
      notes.push("info-not-kept");
    }
  }

  post({ type: "rendered", blob, ext: EXT[target], width: outWidth, height: outHeight, notes });
}

function seeThrough(data: Uint8ClampedArray): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

let webpSupport: Promise<boolean> | null = null;
function canMakeWebp(): Promise<boolean> {
  if (!webpSupport) {
    const probe = new OffscreenCanvas(1, 1);
    probe.getContext("2d");
    webpSupport = probe
      .convertToBlob({ type: "image/webp" })
      .then((b) => b.type === "image/webp")
      .catch(() => false);
  }
  return webpSupport;
}
