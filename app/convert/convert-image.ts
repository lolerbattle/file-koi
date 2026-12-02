/**
 * In-browser image conversion. Reads PNG, JPEG, WebP and AVIF; creates
 * PNG, JPEG and WebP (browsers can't create AVIF files).
 * Nothing is uploaded: decoding and encoding happen on the user's device.
 */

import {
  ConversionError,
  FORMATS,
  hasQuality,
  type ImageFormat,
  type ImageOutputFormat,
} from "./formats";

/** Image facts read from the file's header, without decoding it. */
export type ImageInfo = { format: ImageFormat; width: number; height: number };

/**
 * Upper limit on image size. Decoding needs about 4 bytes per pixel and the
 * canvas needs as much again, so 50 MP is roughly 400 MB of memory.
 */
const MAX_PIXELS = 50_000_000;

/** Quality range for the lossy formats (JPEG and WebP), as a percentage. */
export const MIN_QUALITY = 10;
export const MAX_QUALITY = 100;
export const DEFAULT_QUALITY = 92;

export function formatDimensions(width: number, height: number): string {
  return `${width.toLocaleString()} × ${height.toLocaleString()}`;
}

export async function readBytes(file: Blob, start: number, length: number) {
  return new DataView(await file.slice(start, start + length).arrayBuffer());
}

export const ascii = (view: DataView, start: number, length: number) =>
  view.byteLength < start + length
    ? ""
    : String.fromCharCode(
        ...new Uint8Array(view.buffer, view.byteOffset + start, length),
      );

/**
 * Works out the real format and the pixel size from the file's header.
 * Returns null for anything that isn't a readable PNG, JPEG, WebP or AVIF,
 * including a renamed non-image or a file whose header is damaged.
 */
export async function inspectImage(file: File): Promise<ImageInfo | null> {
  const head = await readBytes(file, 0, 32);
  const byte = (i: number) => (i < head.byteLength ? head.getUint8(i) : -1);

  // AVIF: an ISO media file ("ftyp" box first) branded as AVIF. Other
  // files of this family (HEIC, MP4) are left out.
  if (ascii(head, 4, 4) === "ftyp") {
    const size = await avifSize(file);
    return size && checked("avif", size.width, size.height);
  }

  // PNG: 8-byte signature, then the IHDR chunk holding width and height.
  if (byte(0) === 0x89 && ascii(head, 1, 3) === "PNG" && ascii(head, 12, 4) === "IHDR") {
    if (head.byteLength < 24) return null;
    return checked("png", head.getUint32(16), head.getUint32(20));
  }

  // JPEG: starts with an SOI marker; the size is in the first SOF segment.
  if (byte(0) === 0xff && byte(1) === 0xd8 && byte(2) === 0xff) {
    const size = await jpegSize(file);
    return size && checked("jpeg", size.width, size.height);
  }

  // WebP: a RIFF container whose first chunk says which flavour it is.
  if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 4) === "WEBP") {
    const chunk = ascii(head, 12, 4);
    if (head.byteLength < 30) return null;
    if (chunk === "VP8 " && byte(23) === 0x9d && byte(24) === 0x01 && byte(25) === 0x2a) {
      return checked(
        "webp",
        head.getUint16(26, true) & 0x3fff,
        head.getUint16(28, true) & 0x3fff,
      );
    }
    if (chunk === "VP8L" && byte(20) === 0x2f) {
      const bits = head.getUint32(21, true);
      return checked("webp", (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (chunk === "VP8X") {
      const u24 = (i: number) => byte(i) | (byte(i + 1) << 8) | (byte(i + 2) << 16);
      return checked("webp", u24(24) + 1, u24(27) + 1);
    }
    return null;
  }

  return null;
}

function checked(format: ImageFormat, width: number, height: number): ImageInfo | null {
  return width > 0 && height > 0 ? { format, width, height } : null;
}

/** Walks the JPEG's segments until it finds the frame header (SOFn). */
async function jpegSize(file: File) {
  let offset = 2;
  // Bounded so a damaged file can't keep us looping.
  for (let steps = 0; steps < 10_000 && offset + 4 <= file.size; steps++) {
    const view = await readBytes(file, offset, 9);
    if (view.byteLength < 4) return null;
    if (view.getUint8(0) !== 0xff) {
      offset++; // stray byte between segments; decoders skip these too
      continue;
    }
    const marker = view.getUint8(1);
    if (marker === 0xff) {
      offset++; // fill byte before a marker
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2; // markers with no length field
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // ended before a frame header
    const isFrameHeader =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrameHeader) {
      if (view.byteLength < 9) return null;
      return { height: view.getUint16(5), width: view.getUint16(7) };
    }
    const length = view.getUint16(2);
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
}

/** Upper bounds on how much of an AVIF file is read to find its size. */
const MAX_META_BYTES = 4 * 1024 * 1024;
const MAX_MOOV_BYTES = 16 * 1024 * 1024;

export type Box = { type: string; start: number; body: number; end: number };

/** The boxes (ISO media file building blocks) between start and end. */
export function* boxesIn(view: DataView, start: number, end: number): Generator<Box> {
  let offset = start;
  while (offset + 8 <= end) {
    let size = view.getUint32(offset);
    const type = ascii(view, offset + 4, 4);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) return;
      size = Number(view.getBigUint64(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = end - offset; // runs to the end
    }
    if (size < header || offset + size > end) return;
    yield { type, start: offset, body: offset + header, end: offset + size };
    offset += size;
  }
}

export const childBox = (view: DataView, parent: Box, type: string, skip = 0) => {
  for (const box of boxesIn(view, parent.body + skip, parent.end)) {
    if (box.type === type) return box;
  }
  return null;
};

/**
 * Finds an AVIF's pixel size: the "ispe" property of its primary image,
 * or for an animation without one, the size of its video track.
 */
async function avifSize(file: File) {
  try {
    // Walk the top-level boxes reading only their 8–16 byte headers (the
    // image data box can be huge), and load just the small ones needed.
    let ftyp: DataView | null = null;
    let meta: DataView | null = null;
    let moov: DataView | null = null;
    let offset = 0;
    for (let steps = 0; steps < 1000 && offset + 8 <= file.size; steps++) {
      const head = await readBytes(file, offset, 16);
      let size = head.getUint32(0);
      const type = ascii(head, 4, 4);
      if (size === 1) {
        if (head.byteLength < 16) return null;
        size = Number(head.getBigUint64(8));
      } else if (size === 0) {
        size = file.size - offset; // runs to the end
      }
      if (size < 8 || offset + size > file.size) return null;

      if (type === "ftyp" && size <= 4096) {
        ftyp = await readBytes(file, offset, size);
        // Not an AVIF (e.g. an MP4 video): stop before reading the rest.
        if (!isAvifBrand(ftyp)) return null;
      }
      if (type === "meta" && size <= MAX_META_BYTES) meta = await readBytes(file, offset, size);
      if (type === "moov" && size <= MAX_MOOV_BYTES) moov = await readBytes(file, offset, size);
      offset += size;
    }

    if (!ftyp || !isAvifBrand(ftyp)) return null;
    return (meta && primaryImageSize(meta)) ?? (moov && trackSize(moov)) ?? null;
  } catch {
    // A box pointing past its own end, or similar damage.
    return null;
  }
}

/** Whether the "ftyp" box lists AVIF (still) or AVIS (animated). */
function isAvifBrand(ftyp: DataView) {
  const [box] = boxesIn(ftyp, 0, ftyp.byteLength);
  if (!box) return false;
  // Major brand, minor version, then compatible brands.
  for (let at = box.body; at + 4 <= box.end; at += at === box.body ? 8 : 4) {
    const brand = ascii(ftyp, at, 4);
    if (brand === "avif" || brand === "avis") return true;
  }
  return false;
}

function primaryImageSize(view: DataView) {
  const [meta] = boxesIn(view, 0, view.byteLength);
  if (!meta || meta.type !== "meta") return null;
  // "meta" is a full box: 4 bytes of version and flags before its children.
  const metaBody = { ...meta, body: meta.body + 4 };
  const iprp = childBox(view, metaBody, "iprp");
  const ipco = iprp && childBox(view, iprp, "ipco");
  if (!ipco) return null;

  // Properties, in order; associations refer to them by 1-based index.
  const properties = [...boxesIn(view, ipco.body, ipco.end)];
  const sizeOf = (box: Box | undefined) =>
    box?.type === "ispe" && box.body + 12 <= box.end
      ? { width: view.getUint32(box.body + 4), height: view.getUint32(box.body + 8) }
      : null;

  // Which item is the main image, and which properties belong to it.
  const pitm = childBox(view, metaBody, "pitm");
  const ipma = iprp && childBox(view, iprp, "ipma");
  if (pitm && ipma) {
    const primary =
      view.getUint8(pitm.body) === 0 ? view.getUint16(pitm.body + 4) : view.getUint32(pitm.body + 4);
    const version = view.getUint8(ipma.body);
    const wideIndex = (view.getUint8(ipma.body + 3) & 1) === 1;
    let at = ipma.body + 8;
    const entries = view.getUint32(ipma.body + 4);
    for (let e = 0; e < entries && at < ipma.end; e++) {
      const item = version < 1 ? view.getUint16(at) : view.getUint32(at);
      at += version < 1 ? 2 : 4;
      const count = view.getUint8(at++);
      for (let a = 0; a < count && at < ipma.end; a++) {
        const index = wideIndex ? view.getUint16(at) & 0x7fff : view.getUint8(at) & 0x7f;
        at += wideIndex ? 2 : 1;
        const size = item === primary ? sizeOf(properties[index - 1]) : null;
        if (size) return size;
      }
    }
  }

  // Fallback: the largest declared size. Tiles and thumbnails are smaller
  // than the whole picture, so this never underestimates.
  let best: { width: number; height: number } | null = null;
  for (const box of properties) {
    const size = sizeOf(box);
    if (size && (!best || size.width * size.height > best.width * best.height)) best = size;
  }
  return best;
}

/** Size of the first video track, from its "tkhd" box (16.16 fixed point). */
function trackSize(view: DataView) {
  const [moov] = boxesIn(view, 0, view.byteLength);
  if (!moov || moov.type !== "moov") return null;
  for (const trak of boxesIn(view, moov.body, moov.end)) {
    if (trak.type !== "trak") continue;
    const tkhd = childBox(view, trak, "tkhd");
    if (!tkhd) continue;
    const at = tkhd.body + 4 + (view.getUint8(tkhd.body) === 1 ? 32 : 20) + 52;
    if (at + 8 > tkhd.end) continue;
    const width = Math.round(view.getUint32(at) / 65536);
    const height = Math.round(view.getUint32(at + 4) / 65536);
    if (width > 0 && height > 0) return { width, height };
  }
  return null;
}

/** Throws a user-facing error if the image is too big to convert at all. */
export function assertNotTooLarge({ width, height }: { width: number; height: number }) {
  if (width * height > MAX_PIXELS) {
    const megapixels = Math.round((width * height) / 1_000_000);
    throw new ConversionError(
      `This image is ${formatDimensions(width, height)} pixels (${megapixels} megapixels), which is too large to convert in the browser. The limit is ${MAX_PIXELS / 1_000_000} megapixels; try a smaller copy.`,
    );
  }
}

export function tooLargeForDevice(width: number, height: number) {
  return new ConversionError(
    `This image (${formatDimensions(width, height)} pixels) is too large for this device to convert. Try a smaller copy, or convert it on a computer.`,
  );
}

/**
 * Makes a canvas of the given size and checks it actually works. Some
 * browsers (notably Safari on iPhone and iPad, at about 16.7 MP) cap canvas
 * size, and past the cap they fail silently instead of throwing.
 */
export function createWorkingCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  try {
    ctx.fillStyle = "#000";
    ctx.fillRect(width - 1, height - 1, 1, 1);
    const alpha = ctx.getImageData(width - 1, height - 1, 1, 1).data[3];
    ctx.clearRect(width - 1, height - 1, 1, 1);
    return alpha === 255 ? { canvas, ctx } : null;
  } catch {
    return null;
  }
}

export async function convertImage(
  file: File,
  info: ImageInfo,
  target: ImageOutputFormat,
  /** Percentage, used only for JPEG and WebP. Clamped to the allowed range. */
  quality: number = DEFAULT_QUALITY,
): Promise<Blob> {
  // Check size from the header before decoding, so an oversized image is
  // refused before it can use up the device's memory.
  assertNotTooLarge(info);

  // Probe the canvas before decoding, too, so a device that can't hold an
  // image this big says so without first decoding it.
  let surface = createWorkingCanvas(info.width, info.height);
  if (!surface) throw tooLargeForDevice(info.width, info.height);

  let bitmap: ImageBitmap;
  try {
    // Applies EXIF orientation, so phone photos come out the right way up.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new ConversionError(
      info.format === "avif"
        ? "We couldn't open this AVIF image. Your browser may not support AVIF (try a recent Chrome, Edge, Firefox or Safari), or the file may be damaged."
        : "We couldn't read this image. It may be damaged or only partly downloaded.",
    );
  }

  try {
    const { width, height } = bitmap;
    // Backstop in case the header lied about the size.
    assertNotTooLarge({ width, height });

    // A rotated photo decodes with width and height swapped, so it needs
    // a canvas of the other shape. Free the first one before making it.
    if (surface.canvas.width !== width || surface.canvas.height !== height) {
      surface.canvas.width = 0;
      surface = createWorkingCanvas(width, height);
      if (!surface) throw tooLargeForDevice(width, height);
    }
    const { canvas, ctx } = surface;

    if (target === "jpeg") {
      // JPEG has no transparency; without this, see-through areas turn black.
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(bitmap, 0, 0);
    return await encodeCanvas(canvas, target, quality);
  } finally {
    bitmap.close();
  }
}

/** Saves the canvas as a file in the target format. */
export async function encodeCanvas(
  canvas: HTMLCanvasElement,
  target: ImageOutputFormat,
  /** Percentage, used only for JPEG and WebP. Clamped to the allowed range. */
  quality: number,
): Promise<Blob> {
  const safeQuality = Number.isFinite(quality)
    ? Math.min(MAX_QUALITY, Math.max(MIN_QUALITY, Math.round(quality)))
    : DEFAULT_QUALITY;
  const { mime, label } = FORMATS[target];
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, mime, hasQuality(target) ? safeQuality / 100 : undefined),
  );

  // No file at all means the browser ran out of room for this image.
  if (!blob) throw tooLargeForDevice(canvas.width, canvas.height);
  // Browsers that can't encode a format silently fall back to PNG,
  // so check what we actually got before offering it as a download.
  if (blob.type !== mime) {
    throw new ConversionError(
      `Your browser can't create ${label} files. Try Chrome, Edge or Firefox.`,
    );
  }
  return blob;
}
