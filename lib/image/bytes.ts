/** Small helpers for reading and building binary image files. */

export type Bytes = Uint8Array<ArrayBuffer>;

export function u16be(b: Bytes, i: number): number {
  return (b[i] << 8) | b[i + 1];
}

export function u16le(b: Bytes, i: number): number {
  return b[i] | (b[i + 1] << 8);
}

export function u24le(b: Bytes, i: number): number {
  return b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
}

export function u32be(b: Bytes, i: number): number {
  return ((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
}

export function u32le(b: Bytes, i: number): number {
  return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + ((b[i + 3] << 24) >>> 0);
}

export function ascii(b: Bytes, start: number, length: number): string {
  let s = "";
  for (let i = start; i < start + length && i < b.length; i++) {
    s += String.fromCharCode(b[i]);
  }
  return s;
}

export function concat(parts: Bytes[]): Bytes {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}
