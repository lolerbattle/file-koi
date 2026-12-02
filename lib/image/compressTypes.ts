export type OutputFormat = "original" | "jpeg" | "webp" | "png";

export type CompressSettings = {
  /** 0.1 – 1. Ignored for PNG output, which never loses quality. */
  quality: number;
  /** Shrink to fit within these, keeping the shape. null = no limit. */
  maxWidth: number | null;
  maxHeight: number | null;
  format: OutputFormat;
  stripMetadata: boolean;
};

/** Things worth telling the person about a finished picture. */
export type CompressNote =
  /** The new version was bigger, so we gave back the original. */
  | "kept-original"
  /** Kept the original, and removed its hidden info without re-saving. */
  | "kept-original-cleaned"
  /** Kept the original, but couldn't remove its hidden info. */
  | "kept-original-has-info"
  /** They asked for a different format and it came out bigger. */
  | "bigger-after-convert"
  /** PNG never loses quality, so the slider made no difference. */
  | "png-lossless"
  /** This browser can't make WebP files, so we made a JPG. */
  | "webp-unsupported"
  /** HEIC can't be made in the browser, so we made a JPG. */
  | "heic-to-jpeg"
  /** Asked to keep camera info but this format can't carry it over. */
  | "info-not-kept"
  /** Transparent areas were filled with white (JPG has no transparency). */
  | "transparency-filled";

export type CompressErrorCode =
  | "not-image"
  | "broken"
  | "too-big"
  | "heic-failed"
  | "out-of-memory";

export type CompressRequest = {
  id: number;
  file: File;
  settings: CompressSettings;
};

export type CompressSuccess = {
  id: number;
  ok: true;
  blob: Blob;
  /** File extension for the result, without the dot. */
  ext: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  notes: CompressNote[];
  /** For HEIC originals (which most browsers can't show): a viewable copy. */
  previewBlob?: Blob;
  /** Size of the newly made file, even if we gave back the original instead. */
  encodedSize: number;
  /**
   * Sizes of a small full-detail patch of the picture at a few quality
   * levels. Its shape lets the page estimate sizes instantly while the
   * slider moves. null when quality has no effect (PNG).
   */
  curve: SizePoint[] | null;
  /** Whether the original is given back if the new file comes out bigger. */
  keepIfBigger: boolean;
};

/** File size (bytes) at a given quality (0–1). */
export type SizePoint = { q: number; bytes: number };

export type CompressFailure = { id: number; ok: false; error: CompressErrorCode };

export type CompressResponse = CompressSuccess | CompressFailure;

/** Above this many pixels, decoding can run the browser out of memory. */
export const MAX_PIXELS = 50_000_000;
