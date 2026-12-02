import type { UpscaleScale } from "./types";

/**
 * Biggest result we'll make. A picture this size needs about 256 MB of
 * memory just to hold, which is about as much as browsers reliably allow.
 */
export const MAX_OUTPUT_PIXELS = 64_000_000;

/** Above this, it still works but can be slow and memory-hungry. */
export const CAUTION_OUTPUT_PIXELS = 36_000_000;

/** Biggest input we'll open at all. */
export const MAX_INPUT_PIXELS = 25_000_000;

export type SizeCheck =
  | { level: "fine" }
  | { level: "slow" }
  | { level: "too-big"; suggestion: "use-2x" | "smaller" };

export function outputSize(width: number, height: number, scale: UpscaleScale) {
  return { width: width * scale, height: height * scale };
}

export function checkSize(width: number, height: number, scale: UpscaleScale): SizeCheck {
  const pixels = width * height * scale * scale;
  if (width * height > MAX_INPUT_PIXELS || pixels > MAX_OUTPUT_PIXELS) {
    const fitsAt2x = width * height <= MAX_INPUT_PIXELS && width * height * 4 <= MAX_OUTPUT_PIXELS;
    return { level: "too-big", suggestion: scale === 4 && fitsAt2x ? "use-2x" : "smaller" };
  }
  if (pixels > CAUTION_OUTPUT_PIXELS) return { level: "slow" };
  return { level: "fine" };
}
