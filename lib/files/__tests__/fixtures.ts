/**
 * Test fixtures built as byte arrays in code — no binary files committed.
 * Each builder produces the smallest header that a real file of that type
 * would have, which is all detection looks at.
 */

export type Part = Uint8Array | readonly number[] | string;

/** Concatenates parts; strings are written as Latin-1 bytes. */
export function bytes(...parts: Part[]): Uint8Array {
  const arrays = parts.map((p) =>
    typeof p === "string"
      ? Uint8Array.from(p, (c) => c.charCodeAt(0) & 0xff)
      : Uint8Array.from(p),
  );
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

export const zeros = (n: number) => new Uint8Array(n);
export const filled = (n: number, byte: number) => new Uint8Array(n).fill(byte);
export const u16le = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
export const u32le = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
export const u32be = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

/** Deterministic pseudo-random bytes (mulberry32), so tests never flake. */
export function randomBytes(length: number, seed = 1): Uint8Array {
  let a = seed >>> 0;
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    out[i] = ((t ^ (t >>> 14)) >>> 0) & 0xff;
  }
  return out;
}

export function file(data: Uint8Array, name: string): File {
  return new File([data as BlobPart], name);
}

/** A File that reports `size` without allocating it. */
export function fileWithSize(data: Uint8Array, name: string, size: number): File {
  const f = file(data, name);
  Object.defineProperty(f, "size", { value: size });
  return f;
}

// --- Images ----------------------------------------------------------------

export const jpg = () =>
  bytes([0xff, 0xd8, 0xff, 0xe0], [0x00, 0x10], "JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0], zeros(64), [0xff, 0xd9]);

export const png = () =>
  bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    u32be(13), "IHDR", u32be(1), u32be(1), [8, 6, 0, 0, 0], zeros(4),
    u32be(0), "IEND", zeros(4),
  );

export const riff = (form: string, body: Uint8Array) =>
  bytes("RIFF", u32le(4 + body.length), form, body);

export const webp = () => riff("WEBP", bytes("VP8 ", u32le(10), zeros(10)));

/** ISO BMFF: an ftyp box (size can be overridden) followed by an mdat box. */
export function ftyp(major: string, compatible: string[] = [], opts: { size?: number } = {}) {
  const size = opts.size ?? 16 + 4 * compatible.length;
  return bytes(u32be(size), "ftyp", major, u32be(0), ...compatible, u32be(16), "mdat", zeros(8));
}

export const heic = () => ftyp("heic", ["mif1", "heic"]);

// --- Documents -------------------------------------------------------------

export function pdf(opts: { version?: string; ending?: Part } = {}) {
  const body = "1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n";
  // Line 2 is the binary comment real PDF writers add (bytes >= 0x80) so
  // tools treat the file as binary; it also keeps it from looking like text.
  return bytes(`%PDF-${opts.version ?? "1.7"}\n`, "%\xE2\xE3\xCF\xD3\n", body, opts.ending ?? "%%EOF\n");
}

interface ZipOptions {
  eocd?: Partial<Record<"disk" | "cdDisk" | "diskEntries" | "entries" | "cdSize" | "cdOffset", number>>;
  zip64Locator?: boolean;
  comment?: string;
}

/** A stored (uncompressed, empty-entry) ZIP with the given entry names. */
export function zip(names: string[], opts: ZipOptions = {}): Uint8Array {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const name of names) {
    const n = bytes(name);
    const local = bytes(
      [0x50, 0x4b, 3, 4], u16le(20), u16le(0), u16le(0), u16le(0), u16le(0),
      u32le(0), u32le(0), u32le(0), u16le(n.length), u16le(0), n,
    );
    const central = bytes(
      [0x50, 0x4b, 1, 2], u16le(20), u16le(20), u16le(0), u16le(0), u16le(0), u16le(0),
      u32le(0), u32le(0), u32le(0), u16le(n.length), u16le(0), u16le(0),
      u16le(0), u16le(0), u32le(0), u32le(offset), n,
    );
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const cd = bytes(...centrals);
  const locator = opts.zip64Locator
    ? bytes([0x50, 0x4b, 6, 7], u32le(0), u32le(0), u32le(0), u32le(1))
    : zeros(0);
  const comment = bytes(opts.comment ?? "");
  const e = {
    disk: 0, cdDisk: 0, diskEntries: names.length, entries: names.length,
    cdSize: cd.length, cdOffset: offset, ...opts.eocd,
  };
  const eocd = bytes(
    [0x50, 0x4b, 5, 6], u16le(e.disk), u16le(e.cdDisk), u16le(e.diskEntries),
    u16le(e.entries), u32le(e.cdSize), u32le(e.cdOffset), u16le(comment.length), comment,
  );
  return bytes(...locals, cd, locator, eocd);
}

export const PPTX_ENTRIES = [
  "[Content_Types].xml",
  "_rels/.rels",
  "ppt/presentation.xml",
  "ppt/slides/slide1.xml",
];
export const pptx = (extra: string[] = []) => zip([...PPTX_ENTRIES, ...extra]);

// --- Video -----------------------------------------------------------------

export const mp4 = () => ftyp("isom", ["isom", "iso2", "avc1", "mp41"]);
export const mov = () => ftyp("qt  ", ["qt  "]);
export const avi = () =>
  riff("AVI ", bytes("LIST", u32le(4 + 8 + 56), "hdrl", "avih", u32le(56), zeros(56)));

// --- Audio -----------------------------------------------------------------

/** One MPEG-1 Layer III frame: 128 kbps, 44.1 kHz, no padding = 417 bytes. */
export const mp3Frame = () => bytes([0xff, 0xfb, 0x90, 0x00], zeros(413));
export const mp3Frames = (n = 3) => bytes(...Array.from({ length: n }, mp3Frame));

export function id3(tagSize = 64, opts: { major?: number; footer?: boolean; sizeBytes?: number[] } = {}) {
  const major = opts.major ?? 3;
  const flags = opts.footer ? 0x10 : 0;
  const size = opts.sizeBytes ?? [
    (tagSize >> 21) & 0x7f, (tagSize >> 14) & 0x7f, (tagSize >> 7) & 0x7f, tagSize & 0x7f,
  ];
  const footer = opts.footer ? bytes("3DI", [major, 0, flags], size) : zeros(0);
  return bytes("ID3", [major, 0, flags], size, zeros(tagSize), footer);
}

export const mp3 = () => bytes(id3(), mp3Frames());

export const wav = (before: Uint8Array = zeros(0)) =>
  riff(
    "WAVE",
    bytes(before, "fmt ", u32le(16), [1, 0, 2, 0], u32le(44100), u32le(176400), [4, 0, 16, 0], "data", u32le(8), zeros(8)),
  );

// --- Text ------------------------------------------------------------------

/** UTF-8 encode a string (unlike `bytes`, which writes Latin-1). */
export const utf8 = (s: string) => new TextEncoder().encode(s);
export const txt = () => utf8("Meeting notes\r\n\t- Café ☕ at 10:00\n- Ship it 🚀\f\n");

// --- Hostile ---------------------------------------------------------------

/** Windows executable: "MZ" header. */
export const exe = () => bytes("MZ", [0x90, 0x00, 0x03, 0x00], zeros(58), "PE\0\0", zeros(128));
