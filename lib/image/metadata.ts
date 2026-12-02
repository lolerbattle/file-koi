/**
 * Reading and removing hidden photo info (location, camera model, date
 * taken…) without re-saving the picture, so quality is untouched.
 *
 * JPEG keeps this in "APP" segments, PNG in text chunks, WebP in EXIF/XMP
 * chunks. We drop those and keep the parts that affect how the picture
 * looks (colour profile, and the rotation flag for JPEGs).
 */
import { ascii, concat, u16be, u32be, u32le, type Bytes } from "./bytes";

// ---------- JPEG ----------

type Segment = { marker: number; start: number; end: number };

function jpegSegments(b: Bytes): { segments: Segment[]; scanStart: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const segments: Segment[] = [];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++; // padding byte
      continue;
    }
    if (marker === 0xda) return { segments, scanStart: i }; // image data starts
    if (marker === 0xd9) return null;
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const end = i + 2 + u16be(b, i + 2);
    if (end > b.length || end <= i + 2) return null;
    segments.push({ marker, start: i, end });
    i = end;
  }
  return null;
}

function isExif(b: Bytes, seg: Segment): boolean {
  return seg.marker === 0xe1 && ascii(b, seg.start + 4, 6) === "Exif\0\0";
}

// APP1 (EXIF/XMP), APP12 (Ducky), APP13 (Photoshop/IPTC), COM (comments).
const JPEG_METADATA_MARKERS = new Set([0xe1, 0xec, 0xed, 0xfe]);

/** Finds the rotation flag's position inside an EXIF segment. */
function orientationEntry(
  b: Bytes,
  seg: Segment,
): { offset: number; little: boolean } | null {
  const tiff = seg.start + 10;
  if (tiff + 8 > seg.end) return null;
  const little = b[tiff] === 0x49; // "II" = little-endian
  const r16 = (o: number) => (little ? b[o] | (b[o + 1] << 8) : u16be(b, o));
  const r32 = (o: number) => (little ? u32le(b, o) : u32be(b, o));
  const ifd = tiff + r32(tiff + 4);
  if (ifd + 2 > seg.end) return null;
  const count = r16(ifd);
  for (let k = 0; k < count; k++) {
    const entry = ifd + 2 + k * 12;
    if (entry + 12 > seg.end) return null;
    if (r16(entry) === 0x0112) return { offset: entry + 8, little };
  }
  return null;
}

function readOrientation(b: Bytes, seg: Segment): number {
  const entry = orientationEntry(b, seg);
  if (!entry) return 1;
  const v = entry.little
    ? b[entry.offset] | (b[entry.offset + 1] << 8)
    : u16be(b, entry.offset);
  return v >= 1 && v <= 8 ? v : 1;
}

/** A tiny EXIF block that only says how the photo is rotated. */
function orientationOnlyExif(orientation: number): Bytes {
  // prettier-ignore
  return new Uint8Array([
    0xff, 0xe1, 0x00, 0x22,                     // APP1, length 34
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00,         // "Exif\0\0"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian TIFF, IFD at 8
    0x00, 0x01,                                 // 1 entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, // Orientation, SHORT, 1
    0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,                     // no next IFD
  ]);
}

/**
 * Removes location/camera info from a JPEG without re-saving it. The
 * rotation flag is kept so the photo still shows the right way up.
 * Returns null if the file structure isn't one we recognise.
 */
export function stripJpegMetadata(b: Bytes): Bytes | null {
  const parsed = jpegSegments(b);
  if (!parsed) return null;

  let orientation = 1;
  for (const seg of parsed.segments) {
    if (isExif(b, seg)) orientation = readOrientation(b, seg);
  }

  const parts: Bytes[] = [b.subarray(0, 2)];
  let exifAdded = orientation === 1;
  for (const seg of parsed.segments) {
    if (!exifAdded && seg.marker !== 0xe0) {
      parts.push(orientationOnlyExif(orientation));
      exifAdded = true;
    }
    if (!JPEG_METADATA_MARKERS.has(seg.marker)) {
      parts.push(b.subarray(seg.start, seg.end));
    }
  }
  if (!exifAdded) parts.push(orientationOnlyExif(orientation));
  parts.push(b.subarray(parsed.scanStart));
  return concat(parts);
}

/**
 * Copies the EXIF block from an original JPEG, with the rotation flag
 * reset to "upright" (the new picture is already drawn the right way up).
 */
export function copyableJpegExif(b: Bytes): Bytes | null {
  const parsed = jpegSegments(b);
  const seg = parsed?.segments.find((s) => isExif(b, s));
  if (!seg) return null;
  const copy = b.slice(seg.start, seg.end);
  const local = { marker: seg.marker, start: 0, end: copy.length };
  const entry = orientationEntry(copy, local);
  if (entry) {
    copy[entry.offset] = entry.little ? 1 : 0;
    copy[entry.offset + 1] = entry.little ? 0 : 1;
  }
  return copy;
}

/** Puts an EXIF block into a freshly made JPEG (after its JFIF header). */
export function insertJpegExif(jpeg: Bytes, exif: Bytes): Bytes {
  const parsed = jpegSegments(jpeg);
  const first = parsed?.segments[0];
  const at = first && first.marker === 0xe0 ? first.end : 2;
  return concat([jpeg.subarray(0, at), exif, jpeg.subarray(at)]);
}

// ---------- PNG ----------

const PNG_METADATA_CHUNKS = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);

export function stripPngMetadata(b: Bytes): Bytes | null {
  const parts: Bytes[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const type = ascii(b, i + 4, 4);
    const end = i + 12 + u32be(b, i);
    if (end > b.length) return null;
    if (!PNG_METADATA_CHUNKS.has(type)) parts.push(b.subarray(i, end));
    if (type === "IEND") return concat(parts);
    i = end;
  }
  return null;
}

// ---------- WebP ----------

export function stripWebpMetadata(b: Bytes): Bytes | null {
  const parts: Bytes[] = [b.slice(0, 12)];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = ascii(b, i, 4);
    const size = u32le(b, i + 4);
    const end = i + 8 + size + (size & 1);
    if (end > b.length + 1) return null; // allow a missing final pad byte
    if (type === "VP8X") {
      const chunk = b.slice(i, Math.min(end, b.length));
      chunk[8] &= ~(0x08 | 0x04); // clear the "has EXIF" and "has XMP" flags
      parts.push(chunk);
    } else if (type !== "EXIF" && type !== "XMP ") {
      parts.push(b.subarray(i, Math.min(end, b.length)));
    }
    i = end;
  }
  const out = concat(parts);
  const riffSize = out.length - 8;
  out[4] = riffSize & 0xff;
  out[5] = (riffSize >> 8) & 0xff;
  out[6] = (riffSize >> 16) & 0xff;
  out[7] = (riffSize >>> 24) & 0xff;
  return out;
}
