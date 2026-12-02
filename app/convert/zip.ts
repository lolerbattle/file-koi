/**
 * Minimal ZIP writer. Files are stored as-is, not compressed again: the
 * images are already compressed, so recompressing would cost time for
 * almost no saving. Built in the browser; nothing is uploaded.
 */

export type ZipEntry = { name: string; blob: Blob };

/** Plain ZIP (without the ZIP64 extension) uses 32-bit sizes and offsets. */
const MAX_ZIP_BYTES = 0xffffffff;
const MAX_ENTRIES = 0xffff;
const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const END_RECORD = 22;
/** Version 2.0: the minimum for plain stored files. */
const ZIP_VERSION = 20;
/** Bit 11: file names are UTF-8. */
const UTF8_FLAG = 0x0800;
/** Read files in chunks when computing checksums, to limit memory use. */
const CHUNK_BYTES = 8 * 1024 * 1024;

const encoder = new TextEncoder();

/** Characters that aren't allowed in file names on common systems. */
function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_") || "file";
}

/**
 * Makes names unique, ignoring case (as Windows and macOS do):
 * ["a.jpg", "A.jpg"] → ["a.jpg", "A (2).jpg"].
 */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw) => {
    const name = safeName(raw);
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) {
      candidate = `${base} (${n})${ext}`;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

/** Whether these files fit in a plain ZIP, and so can be zipped at all. */
export function zipFits(entries: { name: string; size: number }[]): boolean {
  if (entries.length > MAX_ENTRIES) return false;
  let total = END_RECORD;
  for (const { name, size } of entries) {
    const nameBytes = encoder.encode(safeName(name)).length;
    if (size > MAX_ZIP_BYTES) return false;
    total += LOCAL_HEADER + CENTRAL_HEADER + 2 * nameBytes + size;
  }
  return total <= MAX_ZIP_BYTES;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

async function crc32(blob: Blob): Promise<number> {
  let crc = 0xffffffff;
  for (let start = 0; start < blob.size; start += CHUNK_BYTES) {
    const bytes = new Uint8Array(
      await blob.slice(start, start + CHUNK_BYTES).arrayBuffer(),
    );
    for (let i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Date and time in the MS-DOS format ZIP uses (local time, 2-second steps). */
function dosDateTime(date: Date) {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    time:
      (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** Builds a .zip of the given files. Names should already be unique. */
export async function createZip(
  entries: ZipEntry[],
  modified: Date = new Date(),
): Promise<Blob> {
  if (!zipFits(entries.map((e) => ({ name: e.name, size: e.blob.size })))) {
    throw new Error("These files are too large to put in one zip.");
  }

  const { time, date } = dosDateTime(modified);
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;

  for (const { name, blob } of entries) {
    const nameBytes = encoder.encode(safeName(name));
    const crc = await crc32(blob);
    const size = blob.size;

    const local = new Uint8Array(LOCAL_HEADER + nameBytes.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true); // local file header signature
    l.setUint16(4, ZIP_VERSION, true);
    l.setUint16(6, UTF8_FLAG, true);
    l.setUint16(8, 0, true); // method: stored
    l.setUint16(10, time, true);
    l.setUint16(12, date, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, size, true); // compressed size
    l.setUint32(22, size, true); // uncompressed size
    l.setUint16(26, nameBytes.length, true);
    l.setUint16(28, 0, true); // extra field length
    local.set(nameBytes, LOCAL_HEADER);

    const entry = new Uint8Array(CENTRAL_HEADER + nameBytes.length);
    const c = new DataView(entry.buffer);
    c.setUint32(0, 0x02014b50, true); // central directory signature
    c.setUint16(4, ZIP_VERSION, true); // version made by
    c.setUint16(6, ZIP_VERSION, true); // version needed
    c.setUint16(8, UTF8_FLAG, true);
    c.setUint16(10, 0, true); // method: stored
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, size, true);
    c.setUint32(24, size, true);
    c.setUint16(28, nameBytes.length, true);
    // Extra field, comment, disk number, attributes: all zero.
    c.setUint32(42, offset, true); // where the local header starts
    entry.set(nameBytes, CENTRAL_HEADER);

    parts.push(local, blob); // the image itself is referenced, not copied
    central.push(entry);
    offset += local.length + size;
  }

  const centralSize = central.reduce((sum, e) => sum + e.length, 0);
  const end = new Uint8Array(END_RECORD);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); // end of central directory signature
  e.setUint16(8, entries.length, true); // entries on this disk
  e.setUint16(10, entries.length, true); // entries in total
  e.setUint32(12, centralSize, true);
  e.setUint32(16, offset, true); // where the central directory starts

  return new Blob([...parts, ...central, end], { type: "application/zip" });
}
