import { ascii, u16be, u16le, u24le, u32be, type Bytes } from "./bytes";

export type SourceKind = "jpeg" | "png" | "webp" | "heic";

export type Sniffed = {
  kind: SourceKind;
  /** Pixel size read from the file header, when we can find it cheaply. */
  width?: number;
  height?: number;
};

export const MIME: Record<SourceKind, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
};

/** How many bytes from the start of a file `sniffImage` wants to see. */
export const SNIFF_BYTES = 512 * 1024;

const HEIC_BRANDS = new Set([
  "heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1",
]);
const AVIF_BRANDS = new Set(["avif", "avis"]);

/**
 * Works out what kind of image a file really is from its first bytes,
 * ignoring its name. Returns null if it isn't an image we can handle.
 */
export function sniffImage(b: Bytes): Sniffed | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { kind: "jpeg", ...jpegSize(b) };
  }
  if (
    b.length >= 24 &&
    b[0] === 0x89 &&
    ascii(b, 1, 3) === "PNG" &&
    ascii(b, 12, 4) === "IHDR"
  ) {
    return { kind: "png", width: u32be(b, 16), height: u32be(b, 20) };
  }
  if (b.length >= 30 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    return { kind: "webp", ...webpSize(b) };
  }
  if (b.length >= 16 && ascii(b, 4, 4) === "ftyp" && isHeic(b)) {
    return { kind: "heic" };
  }
  return null;
}

function isHeic(b: Bytes): boolean {
  const boxSize = Math.min(u32be(b, 0), b.length);
  const brands: string[] = [ascii(b, 8, 4)];
  for (let i = 16; i + 4 <= boxSize; i += 4) brands.push(ascii(b, i, 4));
  if (brands.some((brand) => AVIF_BRANDS.has(brand))) return false;
  return brands.some((brand) => HEIC_BRANDS.has(brand));
}

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function jpegSize(b: Bytes): { width?: number; height?: number } {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return {};
    const marker = b[i + 1];
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (SOF_MARKERS.has(marker)) {
      return { height: u16be(b, i + 5), width: u16be(b, i + 7) };
    }
    if (marker === 0xda || marker === 0xd9) return {};
    i += 2 + u16be(b, i + 2);
  }
  return {};
}

function webpSize(b: Bytes): { width?: number; height?: number } {
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8X") {
    return { width: 1 + u24le(b, 24), height: 1 + u24le(b, 27) };
  }
  if (chunk === "VP8 ") {
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    const [b0, b1, b2, b3] = [b[21], b[22], b[23], b[24]];
    return {
      width: 1 + (((b1 & 0x3f) << 8) | b0),
      height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
    };
  }
  return {};
}
