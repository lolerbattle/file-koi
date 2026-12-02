/**
 * Web Worker that compresses one picture at a time, off the main thread,
 * so the page never freezes. Nothing leaves the device.
 */
import type { Bytes } from "./bytes";
import {
  MAX_PIXELS,
  type CompressErrorCode,
  type CompressNote,
  type CompressRequest,
  type CompressResponse,
  type SizePoint,
} from "./compressTypes";
import {
  copyableJpegExif,
  insertJpegExif,
  stripJpegMetadata,
  stripPngMetadata,
  stripWebpMetadata,
} from "./metadata";
import { MIME, SNIFF_BYTES, sniffImage, type SourceKind } from "./sniff";

type Target = "jpeg" | "webp" | "png";

const EXT: Record<SourceKind, string> = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
  heic: "heic",
};

self.onmessage = async (event: MessageEvent<CompressRequest>) => {
  const { id } = event.data;
  let response: CompressResponse;
  try {
    response = await compress(event.data);
  } catch (err) {
    response = { id, ok: false, error: classify(err) };
  }
  self.postMessage(response);
};

class CompressError extends Error {
  constructor(public code: CompressErrorCode) {
    super(code);
  }
}

function classify(err: unknown): CompressErrorCode {
  if (err instanceof CompressError) return err.code;
  if (err instanceof RangeError) return "out-of-memory";
  const message = err instanceof Error ? err.message.toLowerCase() : "";
  if (message.includes("memory") || message.includes("allocat")) {
    return "out-of-memory";
  }
  return "broken";
}

async function compress({
  id,
  file,
  settings,
}: CompressRequest): Promise<CompressResponse> {
  const head: Bytes = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const sniffed = sniffImage(head);
  if (!sniffed) throw new CompressError("not-image");
  const { kind } = sniffed;

  // Check the size from the header first, so we never try to open a
  // picture that would run the browser out of memory.
  if (sniffed.width && sniffed.height && sniffed.width * sniffed.height > MAX_PIXELS) {
    throw new CompressError("too-big");
  }

  const bitmap = await decode(file, kind);
  const notes: CompressNote[] = [];

  try {
    const originalWidth = bitmap.width;
    const originalHeight = bitmap.height;
    if (originalWidth * originalHeight > MAX_PIXELS) throw new CompressError("too-big");

    // Pick what to save as.
    let target: Target;
    if (settings.format === "original") {
      target = kind === "heic" ? "jpeg" : kind;
      if (kind === "heic") notes.push("heic-to-jpeg");
    } else {
      target = settings.format;
    }
    if (target === "webp" && !(await canMakeWebp())) {
      target = "jpeg";
      notes.push("webp-unsupported");
    }
    if (target === "png") notes.push("png-lossless");

    const { width, height } = fit(
      originalWidth,
      originalHeight,
      settings.maxWidth,
      settings.maxHeight,
    );

    if (target === "jpeg" && (kind === "png" || kind === "webp") && hasTransparency(bitmap)) {
      notes.push("transparency-filled");
    }

    const canvas = drawResized(bitmap, width, height, target === "jpeg");
    const encoded = await canvas.convertToBlob({
      type: MIME[target],
      quality: settings.quality,
    });

    // HEIC can't be shown by most browsers, so make a viewable "before".
    let previewBlob: Blob | undefined;
    if (kind === "heic") {
      const full = drawResized(bitmap, originalWidth, originalHeight, true);
      previewBlob = await full.convertToBlob({ type: "image/jpeg", quality: 0.92 });
    }

    let bytes: Bytes = new Uint8Array(await encoded.arrayBuffer());
    const original: Bytes = new Uint8Array(await file.arrayBuffer());

    if (!settings.stripMetadata) {
      // Re-saving always drops hidden info. Copy it back where we can.
      if (kind === "jpeg" && target === "jpeg") {
        const exif = copyableJpegExif(original);
        if (exif) bytes = insertJpegExif(bytes, exif);
      } else if (kind !== "png") {
        notes.push("info-not-kept");
      }
    }

    const result = new Blob([bytes], { type: MIME[target] });
    const sameFormat = target === kind || settings.format === "original";
    const estimateInfo = {
      encodedSize: result.size,
      curve: await sizeCurve(canvas, target),
      keepIfBigger: sameFormat,
    };

    if (result.size >= file.size && sameFormat) {
      // Compressing didn't help: give back the original picture.
      const kept = keepOriginal(file, kind, original, settings.stripMetadata);
      return {
        id,
        ok: true,
        blob: kept.blob,
        ext: EXT[kind],
        width: originalWidth,
        height: originalHeight,
        originalWidth,
        originalHeight,
        notes: [kept.note, ...notes.filter((n) => n === "png-lossless")],
        previewBlob,
        ...estimateInfo,
      };
    }

    if (result.size >= file.size) notes.push("bigger-after-convert");

    return {
      id,
      ok: true,
      blob: result,
      ext: EXT[target],
      width,
      height,
      originalWidth,
      originalHeight,
      notes,
      previewBlob,
      ...estimateInfo,
    };
  } finally {
    bitmap.close();
  }
}

function keepOriginal(
  file: File,
  kind: SourceKind,
  original: Bytes,
  strip: boolean,
): { blob: Blob; note: CompressNote } {
  if (!strip) return { blob: file, note: "kept-original" };

  const cleaned =
    kind === "jpeg"
      ? stripJpegMetadata(original)
      : kind === "png"
        ? stripPngMetadata(original)
        : kind === "webp"
          ? stripWebpMetadata(original)
          : null;

  if (!cleaned) {
    return { blob: file, note: kind === "heic" ? "kept-original-has-info" : "kept-original" };
  }
  if (cleaned.length >= original.length) return { blob: file, note: "kept-original" };
  return {
    blob: new Blob([cleaned], { type: MIME[kind] }),
    note: "kept-original-cleaned",
  };
}

async function decode(file: File, kind: SourceKind): Promise<ImageBitmap> {
  if (kind !== "heic") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      throw new CompressError("broken");
    }
  }
  // Safari can open HEIC itself; other browsers need the HEIC library,
  // which is only downloaded the first time someone adds a HEIC photo.
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // fall through to the library
  }
  try {
    const { heicTo } = await import("heic-to/next");
    return await heicTo({ blob: file, type: "bitmap" });
  } catch {
    throw new CompressError("heic-failed");
  }
}

/** Shrinks to fit within the limits, keeping the shape. Never enlarges. */
function fit(
  w: number,
  h: number,
  maxW: number | null,
  maxH: number | null,
): { width: number; height: number } {
  const scale = Math.min(1, maxW ? maxW / w : 1, maxH ? maxH / h : 1);
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

/**
 * Draws the picture at a new size. Big reductions are done in halves,
 * which keeps fine detail sharper than one large jump.
 */
function drawResized(
  source: ImageBitmap,
  width: number,
  height: number,
  whiteBackground: boolean,
): OffscreenCanvas {
  let current: ImageBitmap | OffscreenCanvas = source;
  let cw = source.width;
  let ch = source.height;

  while (cw / 2 >= width && ch / 2 >= height) {
    const nw = Math.round(cw / 2);
    const nh = Math.round(ch / 2);
    const step = new OffscreenCanvas(nw, nh);
    const sctx = context(step);
    sctx.drawImage(current, 0, 0, nw, nh);
    current = step;
    cw = nw;
    ch = nh;
  }

  const canvas = new OffscreenCanvas(width, height);
  const ctx = context(canvas);
  if (whiteBackground) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(current, 0, 0, width, height);
  return canvas;
}

function context(canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  // getContext only fails when the canvas is too large for this device.
  if (!ctx) throw new CompressError("out-of-memory");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return ctx;
}

const CURVE_QUALITIES = [0.4, 0.55, 0.7, 0.85, 1];
const CURVE_PATCH = 512;

/**
 * Saves a 512×512 patch from the middle of the finished picture at a few
 * quality levels and notes the sizes. The patch is cut out at full detail
 * (not shrunk), so it compresses like the real picture does. Takes a few
 * milliseconds.
 */
async function sizeCurve(canvas: OffscreenCanvas, target: Target): Promise<SizePoint[] | null> {
  if (target === "png") return null;
  const w = Math.min(CURVE_PATCH, canvas.width);
  const h = Math.min(CURVE_PATCH, canvas.height);
  const patch = new OffscreenCanvas(w, h);
  const ctx = context(patch);
  if (target === "jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
  }
  const sx = Math.floor((canvas.width - w) / 2);
  const sy = Math.floor((canvas.height - h) / 2);
  ctx.drawImage(canvas, sx, sy, w, h, 0, 0, w, h);

  const points: SizePoint[] = [];
  for (const q of CURVE_QUALITIES) {
    const blob = await patch.convertToBlob({ type: MIME[target], quality: q });
    points.push({ q, bytes: blob.size });
  }
  return points;
}

/** Looks at a small copy of the picture for see-through areas. */
function hasTransparency(bitmap: ImageBitmap): boolean {
  const size = 256;
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  ctx.drawImage(bitmap, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) return true;
  }
  return false;
}

let webpSupport: Promise<boolean> | null = null;

/** Safari can't make WebP files from a canvas; it quietly makes PNG. */
function canMakeWebp(): Promise<boolean> {
  if (!webpSupport) {
    const probe = new OffscreenCanvas(1, 1);
    // A canvas must have a drawing context before it can be saved.
    probe.getContext("2d");
    webpSupport = probe
      .convertToBlob({ type: "image/webp" })
      .then((blob) => blob.type === "image/webp")
      .catch(() => false);
  }
  return webpSupport;
}
