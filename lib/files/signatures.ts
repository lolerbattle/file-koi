/**
 * Byte-level detectors. Each one looks at file CONTENTS only — never the
 * name or the browser-supplied MIME type — and answers with a Verdict:
 *
 *   match        positively identified as this type
 *   no           not this type
 *   corrupt      starts like this type but is truncated or malformed
 *   unsupported  is this kind of container, but a variant we refuse
 *                (e.g. macro-enabled presentation, ZIP64)
 *
 * Detectors read the first few KB (`ctx.head`) and, only where a format
 * needs it, small extra slices via `ctx.read`. Nothing is decompressed.
 */

export type UnsupportedReason =
  | "macroPresentation"
  | "zipFormat"
  | "zipTooManyEntries";

export type Verdict =
  | { readonly kind: "match" }
  | { readonly kind: "no" }
  | { readonly kind: "corrupt" }
  | { readonly kind: "unsupported"; readonly reason: UnsupportedReason };

export interface DetectContext {
  /** Total file size in bytes (> 0). */
  readonly size: number;
  /** The first min(size, HEAD_BYTES) bytes. */
  readonly head: Uint8Array;
  /** Bounded read of [start, end), clamped to the file size. Null on failure. */
  read(start: number, end: number): Promise<Uint8Array | null>;
}

export type Detector = (ctx: DetectContext) => Promise<Verdict>;

const MATCH: Verdict = Object.freeze({ kind: "match" });
const NO: Verdict = Object.freeze({ kind: "no" });
const CORRUPT: Verdict = Object.freeze({ kind: "corrupt" });
const unsupported = (reason: UnsupportedReason): Verdict =>
  Object.freeze({ kind: "unsupported", reason });

// ---------------------------------------------------------------------------
// Byte helpers (callers check bounds before calling the uXX readers)

const bytesOf = (s: string): number[] =>
  Array.from(s, (c) => c.charCodeAt(0));

/** Latin-1 decode of b[off, off+len); "" if out of bounds. */
function ascii(b: Uint8Array, off: number, len: number): string {
  if (off < 0 || len < 0 || off + len > b.length) return "";
  let s = "";
  for (let i = off; i < off + len; i++) s += String.fromCharCode(b[i]);
  return s;
}

const u16le = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32le = (b: Uint8Array, o: number) =>
  (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const u32be = (b: Uint8Array, o: number) =>
  ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

/**
 * "partial" means the buffer ended part-way through the signature while
 * every byte present matched. Because `head` holds min(size, HEAD_BYTES),
 * that only happens when the file itself is too short: i.e. truncated.
 */
function checkSig(
  b: Uint8Array,
  sig: readonly number[],
  offset = 0,
): "match" | "partial" | "no" {
  for (let i = 0; i < sig.length; i++) {
    const idx = offset + i;
    if (idx >= b.length) return "partial";
    if (b[idx] !== sig[i]) return "no";
  }
  return "match";
}

/** Four printable ASCII bytes, as used for chunk / atom / brand codes. */
function isFourCC(b: Uint8Array, o: number): boolean {
  if (o < 0 || o + 4 > b.length) return false;
  for (let i = o; i < o + 4; i++) if (b[i] < 0x20 || b[i] > 0x7e) return false;
  return true;
}

function lastIndexOf(b: Uint8Array, pattern: readonly number[]): number {
  outer: for (let i = b.length - pattern.length; i >= 0; i--) {
    for (let j = 0; j < pattern.length; j++) {
      if (b[i + j] !== pattern[j]) continue outer;
    }
    return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// JPEG: FF D8 FF, then a marker byte.

export const detectJpeg: Detector = async ({ head }) => {
  const s = checkSig(head, [0xff, 0xd8, 0xff]);
  if (s === "no") return NO;
  if (s === "partial" || head.length < 4) return CORRUPT;
  // Next byte must be a marker code (C0–FE) or an FF fill byte.
  return head[3] >= 0xc0 ? MATCH : CORRUPT;
};

// ---------------------------------------------------------------------------
// PNG: 8-byte signature, then the mandatory IHDR chunk (length 13).

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export const detectPng: Detector = async ({ head }) => {
  const s = checkSig(head, PNG_SIG);
  if (s === "no") return NO;
  // signature (8) + IHDR length (4) + type (4) + data (13) + CRC (4)
  if (s === "partial" || head.length < 33) return CORRUPT;
  if (u32be(head, 8) !== 13 || ascii(head, 12, 4) !== "IHDR") return CORRUPT;
  return MATCH;
};

// ---------------------------------------------------------------------------
// RIFF family: "RIFF" <u32le size> <form>. WEBP / AVI / WAV differ by form.

const RIFF = bytesOf("RIFF");

function riffForm(
  { head, size }: DetectContext,
  form: string,
): "form" | "no" | "corrupt" {
  const s = checkSig(head, RIFF);
  if (s === "no") return "no";
  if (s === "partial") return "corrupt";
  const f = checkSig(head, bytesOf(form), 8);
  if (f === "no") return "no";
  if (f === "partial") return "corrupt";
  const declared = u32le(head, 4);
  // Allow one byte of slack for writers that omit the final pad byte.
  if (declared < 4 || declared + 8 > size + 1) return "corrupt";
  return "form";
}

export const detectWebp: Detector = async (ctx) => {
  const r = riffForm(ctx, "WEBP");
  if (r !== "form") return r === "no" ? NO : CORRUPT;
  const chunk = ascii(ctx.head, 12, 4);
  return chunk === "VP8 " || chunk === "VP8L" || chunk === "VP8X"
    ? MATCH
    : CORRUPT;
};

export const detectAvi: Detector = async (ctx) => {
  const r = riffForm(ctx, "AVI ");
  if (r !== "form") return r === "no" ? NO : CORRUPT;
  return ascii(ctx.head, 12, 4) === "LIST" && ascii(ctx.head, 20, 4) === "hdrl"
    ? MATCH
    : CORRUPT;
};

export const detectWav: Detector = async (ctx) => {
  const r = riffForm(ctx, "WAVE");
  if (r !== "form") return r === "no" ? NO : CORRUPT;
  // Walk sub-chunks to find "fmt ". JUNK / bext / LIST often come first and
  // can push it past the header slice, so read chunk headers on demand.
  const { head, size } = ctx;
  let off = 12;
  for (let i = 0; i < 32; i++) {
    if (off + 8 > size) return CORRUPT;
    const hdr =
      off + 8 <= head.length
        ? head.subarray(off, off + 8)
        : await ctx.read(off, off + 8);
    if (!hdr || hdr.length < 8 || !isFourCC(hdr, 0)) return CORRUPT;
    const len = u32le(hdr, 4);
    if (ascii(hdr, 0, 4) === "fmt ") {
      return len >= 16 && off + 8 + len <= size ? MATCH : CORRUPT;
    }
    off += 8 + len + (len & 1);
  }
  return CORRUPT;
};

// ---------------------------------------------------------------------------
// PDF: "%PDF-1.0".."%PDF-1.7" or "%PDF-2.0" at offset 0, and a "%%EOF"
// marker somewhere in the last 1024 bytes (junk after it is tolerated).

const PDF_HEADER = /^%PDF-(?:1\.[0-7]|2\.0)(?![0-9])/;
const PDF_TAIL_BYTES = 1024;

export const detectPdf: Detector = async (ctx) => {
  const { head, size } = ctx;
  const s = checkSig(head, bytesOf("%PDF-"));
  if (s === "no") return NO;
  if (s === "partial" || size < 8) return CORRUPT;
  if (!PDF_HEADER.test(ascii(head, 0, Math.min(head.length, 16)))) return NO;
  const tail = await ctx.read(Math.max(0, size - PDF_TAIL_BYTES), size);
  if (!tail) return CORRUPT;
  return lastIndexOf(tail, bytesOf("%%EOF")) === -1 ? CORRUPT : MATCH;
};

// ---------------------------------------------------------------------------
// MP3: MPEG audio Layer III frames, optionally preceded by ID3v2 tags.
//
// A frame sync on its own is weak, so every candidate frame header is fully
// validated AND must be followed by a second valid frame exactly one frame
// length later, with the same version and sample rate.

const BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
// Indexed by the 2-bit version field: 0 = MPEG 2.5, 2 = MPEG 2, 3 = MPEG 1.
const SAMPLE_RATES: Record<number, readonly number[]> = {
  0: [11025, 12000, 8000],
  2: [22050, 24000, 16000],
  3: [44100, 48000, 32000],
};
/** Longest possible Layer III frame (MPEG 1, 320 kbps, 32 kHz, padded). */
const MAX_FRAME_BYTES = 1441;
const ID3_SCAN_BYTES = 8192;
const MAX_ID3_TAGS = 3;
const ID3 = bytesOf("ID3");

interface MpegFrame {
  length: number;
  version: number;
  sampleRateIndex: number;
}

function parseFrame(b: Uint8Array, o: number): MpegFrame | null {
  if (o < 0 || o + 4 > b.length) return null;
  if (b[o] !== 0xff || (b[o + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[o + 1] >> 3) & 0x03; // 1 = reserved
  const layer = (b[o + 1] >> 1) & 0x03; // 1 = Layer III
  const bitrateIndex = b[o + 2] >> 4; // 0 = free, 15 = bad
  const sampleRateIndex = (b[o + 2] >> 2) & 0x03; // 3 = reserved
  const padding = (b[o + 2] >> 1) & 0x01;
  const emphasis = b[o + 3] & 0x03; // 2 = reserved
  if (version === 1 || layer !== 1) return null;
  if (bitrateIndex === 0 || bitrateIndex === 15) return null;
  if (sampleRateIndex === 3 || emphasis === 2) return null;
  const isV1 = version === 3;
  const bitrate = (isV1 ? BITRATES_V1_L3 : BITRATES_V2_L3)[bitrateIndex] * 1000;
  const sampleRate = SAMPLE_RATES[version][sampleRateIndex];
  const length = Math.floor(((isV1 ? 144 : 72) * bitrate) / sampleRate) + padding;
  return { length, version, sampleRateIndex };
}

function hasTwoFrames(b: Uint8Array, o: number): boolean {
  const first = parseFrame(b, o);
  if (!first) return false;
  const second = parseFrame(b, o + first.length);
  return (
    second !== null &&
    second.version === first.version &&
    second.sampleRateIndex === first.sampleRateIndex
  );
}

export const detectMp3: Detector = async (ctx) => {
  const { head, size } = ctx;
  const id3 = checkSig(head, ID3);
  if (id3 === "partial") return CORRUPT;

  if (id3 === "no") {
    // No tag: the first frame must start at offset 0.
    const first = parseFrame(head, 0);
    if (!first) return NO;
    if (first.length + 4 > size) return CORRUPT;
    return hasTwoFrames(head, 0) ? MATCH : NO;
  }

  // Skip up to MAX_ID3_TAGS stacked ID3v2 tags, validating each header.
  let pos = 0;
  for (let n = 0; n < MAX_ID3_TAGS; n++) {
    const hdr =
      pos + 10 <= head.length
        ? head.subarray(pos, pos + 10)
        : await ctx.read(pos, pos + 10);
    if (!hdr) return CORRUPT;
    if (checkSig(hdr, ID3) !== "match") break;
    if (hdr.length < 10) return CORRUPT;
    const major = hdr[3];
    const revision = hdr[4];
    const flags = hdr[5];
    if (major < 2 || major > 4 || revision === 0xff) return CORRUPT;
    if ((hdr[6] | hdr[7] | hdr[8] | hdr[9]) & 0x80) return CORRUPT; // syncsafe
    const tagSize = (hdr[6] << 21) | (hdr[7] << 14) | (hdr[8] << 7) | hdr[9];
    const footer = major === 4 && flags & 0x10 ? 10 : 0;
    const end = pos + 10 + tagSize + footer;
    if (end > size) return CORRUPT;
    pos = end;
  }
  if (pos >= size) return CORRUPT; // tag(s) but no audio at all

  // Scan a bounded window after the tag(s) for two consecutive frames.
  const window = await ctx.read(pos, pos + ID3_SCAN_BYTES + MAX_FRAME_BYTES + 4);
  if (!window) return CORRUPT;
  const limit = Math.min(ID3_SCAN_BYTES, window.length - 4);
  for (let i = 0; i <= limit; i++) {
    if (window[i] === 0xff && hasTwoFrames(window, i)) return MATCH;
  }
  return NO;
};

// ---------------------------------------------------------------------------
// ISO Base Media (MP4 / MOV / HEIC): an "ftyp" box at offset 4. The MAJOR
// brand decides the type — compatible brands are only consulted for the
// generic HEIF brands — because e.g. M4A audio lists isom/mp42 as compatible.

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis"]);
const HEIF_GENERIC_BRANDS = new Set(["mif1", "msf1"]);
const AVIF_BRANDS = new Set(["avif", "avis"]);
const MP4_BRANDS = new Set([
  "isom", "iso2", "iso3", "iso4", "iso5", "iso6",
  "mp41", "mp42", "avc1", "dash", "M4V ",
]);
const LEGACY_MOV_ATOMS = new Set(["moov", "mdat", "wide", "free", "skip"]);
const LEGACY_MOV_PADDING = new Set(["wide", "free", "skip"]);
const MAX_FTYP_BYTES = 512;

type IsoKind = "heic" | "mov" | "mp4" | "other" | "corrupt" | "none";

async function classifyIsoBmff(ctx: DetectContext): Promise<IsoKind> {
  const { head, size } = ctx;
  if (head.length < 8) {
    // Too short to hold a box header; corrupt only if it looks like "ftyp".
    return head.length > 4 && checkSig(head, bytesOf("ftyp"), 4) === "partial"
      ? "corrupt"
      : "none";
  }

  const type = ascii(head, 4, 4);
  if (type === "ftyp") {
    const box = u32be(head, 0);
    if (
      box < 16 ||
      box > MAX_FTYP_BYTES ||
      box > size ||
      box > head.length ||
      (box - 16) % 4 !== 0
    ) {
      return "corrupt";
    }
    const major = ascii(head, 8, 4);
    const compatible: string[] = [];
    for (let o = 16; o < box; o += 4) compatible.push(ascii(head, o, 4));

    if (HEIC_BRANDS.has(major)) return "heic";
    if (HEIF_GENERIC_BRANDS.has(major)) {
      const heic = compatible.some((b) => HEIC_BRANDS.has(b));
      const avif = compatible.some((b) => AVIF_BRANDS.has(b));
      return heic && !avif ? "heic" : "other";
    }
    if (major === "qt  ") return "mov";
    // Container check only: an MP4 brand confirms a genuine MP4 container,
    // but tracks are NOT inspected, so an audio-only MP4 (e.g. ffmpeg's
    // default "isom" output) is accepted here. Video processing must handle
    // "no video track" gracefully.
    if (MP4_BRANDS.has(major)) return "mp4";
    return "other"; // M4A, M4B, avif, crx, 3gp, ... are not on the allowlist
  }

  if (LEGACY_MOV_ATOMS.has(type)) return classifyLegacyMov(ctx, type);
  return "none";
}

/** QuickTime files from before "ftyp" existed start straight with an atom. */
async function classifyLegacyMov(
  ctx: DetectContext,
  type: string,
): Promise<IsoKind> {
  const { head, size } = ctx;
  const declared = u32be(head, 0);
  let next: number;
  if (declared === 0) {
    next = size; // atom runs to end of file
  } else if (declared === 1) {
    if (head.length < 16) return "none";
    const large = u32be(head, 8) * 2 ** 32 + u32be(head, 12);
    if (large < 16 || large > size) return "none";
    next = large;
  } else {
    if (declared < 8 || declared > size) return "none";
    next = declared;
  }

  const padding = LEGACY_MOV_PADDING.has(type);
  // moov or mdat may legitimately be the only atom; padding atoms may not.
  if (next + 8 > size) return padding ? "none" : "mov";

  const hdr =
    next + 8 <= head.length
      ? head.subarray(next, next + 8)
      : await ctx.read(next, next + 8);
  if (!hdr || hdr.length < 8 || !isFourCC(hdr, 4)) return "none";
  if (padding && !LEGACY_MOV_ATOMS.has(ascii(hdr, 4, 4))) return "none";
  return "mov";
}

const isoDetector =
  (kind: "heic" | "mov" | "mp4"): Detector =>
  async (ctx) => {
    const k = await classifyIsoBmff(ctx);
    if (k === kind) return MATCH;
    return k === "corrupt" ? CORRUPT : NO;
  };

export const detectHeic = isoDetector("heic");
export const detectMov = isoDetector("mov");
/** See the note in classifyIsoBmff: container-level check, tracks not inspected. */
export const detectMp4 = isoDetector("mp4");

// ---------------------------------------------------------------------------
// PPTX: a ZIP whose central directory lists [Content_Types].xml and
// ppt/presentation.xml. Only entry NAMES are read; nothing is decompressed.

const ZIP_LOCAL = [0x50, 0x4b, 0x03, 0x04];
const ZIP_CENTRAL = [0x50, 0x4b, 0x01, 0x02];
const ZIP_EOCD = [0x50, 0x4b, 0x05, 0x06];
const ZIP64_LOCATOR = [0x50, 0x4b, 0x06, 0x07];
const EOCD_BYTES = 22;
const ZIP64_LOCATOR_BYTES = 20;
const MAX_ZIP_COMMENT = 0xffff;
const MAX_ZIP_ENTRIES = 10_000;
const MAX_CENTRAL_DIRECTORY_BYTES = 2 * 1024 * 1024;

export const detectPptx: Detector = async (ctx) => {
  const { head, size } = ctx;
  const s = checkSig(head, ZIP_LOCAL);
  if (s === "no") return NO;
  if (s === "partial" || size < 30 + EOCD_BYTES) return CORRUPT;

  // Find the End of Central Directory record in the last 64 KB + 22 bytes.
  // A candidate only counts if its comment length reaches exactly to EOF,
  // so a fake signature planted inside the comment is ignored.
  const tailStart = Math.max(0, size - (MAX_ZIP_COMMENT + EOCD_BYTES));
  const tail = await ctx.read(tailStart, size);
  if (!tail || tail.length !== size - tailStart) return CORRUPT;
  let eocd = -1;
  for (let i = tail.length - EOCD_BYTES; i >= 0; i--) {
    if (
      tail[i] === 0x50 &&
      checkSig(tail, ZIP_EOCD, i) === "match" &&
      i + EOCD_BYTES + u16le(tail, i + 20) === tail.length
    ) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return CORRUPT;

  const disk = u16le(tail, eocd + 4);
  const cdDisk = u16le(tail, eocd + 6);
  const diskEntries = u16le(tail, eocd + 8);
  const entries = u16le(tail, eocd + 10);
  const cdSize = u32le(tail, eocd + 12);
  const cdOffset = u32le(tail, eocd + 16);
  const eocdAbs = tailStart + eocd;

  // ZIP64: sentinel values in any EOCD field, or a ZIP64 locator right
  // before the EOCD record.
  if (
    [disk, cdDisk, diskEntries, entries].includes(0xffff) ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    return unsupported("zipFormat");
  }
  if (eocdAbs >= ZIP64_LOCATOR_BYTES) {
    const loc =
      eocd >= ZIP64_LOCATOR_BYTES
        ? tail.subarray(eocd - ZIP64_LOCATOR_BYTES, eocd)
        : await ctx.read(eocdAbs - ZIP64_LOCATOR_BYTES, eocdAbs);
    if (!loc) return CORRUPT;
    if (checkSig(loc, ZIP64_LOCATOR) === "match") return unsupported("zipFormat");
  }

  // Split / spanned archives.
  if (disk !== 0 || cdDisk !== 0 || diskEntries !== entries) {
    return unsupported("zipFormat");
  }
  if (entries > MAX_ZIP_ENTRIES) return unsupported("zipTooManyEntries");
  if (entries === 0) return NO;
  if (cdOffset + cdSize > eocdAbs) return CORRUPT;
  if (cdSize > MAX_CENTRAL_DIRECTORY_BYTES) return unsupported("zipTooManyEntries");

  const cd =
    cdOffset >= tailStart
      ? tail.subarray(cdOffset - tailStart, cdOffset - tailStart + cdSize)
      : await ctx.read(cdOffset, cdOffset + cdSize);
  if (!cd || cd.length !== cdSize) return CORRUPT;

  let p = 0;
  let hasContentTypes = false;
  let hasPresentation = false;
  let hasMacros = false;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > cd.length || checkSig(cd, ZIP_CENTRAL, p) !== "match") {
      return CORRUPT;
    }
    const nameLen = u16le(cd, p + 28);
    const extraLen = u16le(cd, p + 30);
    const commentLen = u16le(cd, p + 32);
    const nameEnd = p + 46 + nameLen;
    if (nameEnd > cd.length) return CORRUPT;

    // OPC part names are case-insensitive; normalise separators too.
    const name = ascii(cd, p + 46, nameLen).replace(/\\/g, "/").toLowerCase();
    if (name === "[content_types].xml") hasContentTypes = true;
    if (name === "ppt/presentation.xml") hasPresentation = true;
    const basename = name.slice(name.lastIndexOf("/") + 1);
    if (basename === "vbaproject.bin" || name.startsWith("ppt/activex/")) {
      hasMacros = true;
    }
    p = nameEnd + extraLen + commentLen;
  }

  if (!hasContentTypes || !hasPresentation) return NO; // plain ZIP, DOCX, XLSX, JAR, APK...
  if (hasMacros) return unsupported("macroPresentation");
  return MATCH;
};

// ---------------------------------------------------------------------------
// TXT: plain text has no signature, so it is identified by elimination.
// The registry marks it as a FALLBACK: it is only tried when no other
// detector recognised anything (not even a damaged file), so a PDF named
// .txt is a mismatch, never "text".
//
// Accepted: ASCII and UTF-8 (with or without a BOM). Rejected: null bytes,
// control characters other than tab / LF / CR / FF (C0, DEL and C1), and
// any invalid UTF-8 (overlongs, surrogates, > U+10FFFF). UTF-16/32 are
// rejected — their BOMs and null bytes fail these rules.
//
// Limitation: only the first and last 4 KB are sampled, so binary data in
// the middle of a large file is not seen. Anything that processes text
// files must treat them strictly as text: never execute them or render
// them as HTML.

const TEXT_SAMPLE_BYTES = 4096;

function isAllowedAscii(c: number): boolean {
  if (c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d) return true;
  return c >= 0x20 && c !== 0x7f;
}

/**
 * Validates b[from, to) as UTF-8 text. `fromFileStart` / `toFileEnd` say
 * whether the sample boundaries are real file boundaries; if not, a
 * multi-byte character cut in half by the sample window is tolerated.
 */
function isTextSample(
  b: Uint8Array,
  from: number,
  to: number,
  fromFileStart: boolean,
  toFileEnd: boolean,
): boolean {
  let i = from;
  if (!fromFileStart) {
    // Skip up to 3 continuation bytes belonging to a character cut off
    // at the start of the window.
    let skipped = 0;
    while (i < to && skipped < 3 && (b[i] & 0xc0) === 0x80) {
      i++;
      skipped++;
    }
  }

  while (i < to) {
    const c = b[i];
    if (c < 0x80) {
      if (!isAllowedAscii(c)) return false;
      i++;
      continue;
    }

    // Lead byte: sequence length and the valid range of the FIRST
    // continuation byte (this is what rules out overlongs, surrogates
    // and code points above U+10FFFF).
    let extra: number;
    let lo = 0x80;
    let hi = 0xbf;
    if (c >= 0xc2 && c <= 0xdf) {
      extra = 1; // C2 80–C2 9F (C1 controls) is rejected after the loop below
    } else if (c === 0xe0) {
      extra = 2;
      lo = 0xa0;
    } else if ((c >= 0xe1 && c <= 0xec) || c === 0xee || c === 0xef) {
      extra = 2;
    } else if (c === 0xed) {
      extra = 2;
      hi = 0x9f; // no UTF-16 surrogates
    } else if (c === 0xf0) {
      extra = 3;
      lo = 0x90;
    } else if (c >= 0xf1 && c <= 0xf3) {
      extra = 3;
    } else if (c === 0xf4) {
      extra = 3;
      hi = 0x8f; // max U+10FFFF
    } else {
      return false; // stray continuation byte, C0/C1 overlong lead, or F5–FF
    }

    for (let k = 1; k <= extra; k++) {
      if (i + k >= to) {
        // Character runs past the window: fine if the file continues.
        return !toFileEnd;
      }
      const cont = b[i + k];
      const min = k === 1 ? lo : 0x80;
      const max = k === 1 ? hi : 0xbf;
      if (cont < min || cont > max) return false;
    }
    if (c === 0xc2 && b[i + 1] <= 0x9f) return false; // C1 control
    i += extra + 1;
  }
  return true;
}

export const detectText: Detector = async (ctx) => {
  const { head, size } = ctx;
  const bom = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
  if (!isTextSample(head, bom, head.length, true, head.length === size)) return NO;

  if (size > head.length) {
    const tailStart = Math.max(head.length, size - TEXT_SAMPLE_BYTES);
    const tail = await ctx.read(tailStart, size);
    if (!tail) return CORRUPT;
    // The tail never starts at a guaranteed character boundary (it may
    // continue a character the head cut in half).
    if (!isTextSample(tail, 0, tail.length, false, true)) return NO;
  }
  return MATCH;
};
