/**
 * Instant file-size estimates while the quality slider moves.
 *
 * Each finished picture teaches us two things:
 *  - a "curve": how a small full-detail patch's size changes with quality
 *    (its shape), and
 *  - "anchors": the real full-size result at the qualities tried so far.
 * The estimate takes the nearest real anchor and scales it by the curve's
 * shape. The more slider positions visited, the closer it gets.
 */
import type { CompressSettings, CompressSuccess, SizePoint } from "./compressTypes";

export type SizeModel = {
  /** Settings (other than quality) this model is valid for. */
  key: string;
  curve: SizePoint[] | null;
  anchors: SizePoint[];
  keepIfBigger: boolean;
  /** Size of the original we give back, once we've seen it happen. */
  keptSize: number | null;
};

export type Estimate = { size: number; kept: boolean };

const MAX_ANCHORS = 8;

/** Everything except quality: changing these changes the whole curve. */
export function settingsKey(s: CompressSettings): string {
  return JSON.stringify([s.format, s.maxWidth, s.maxHeight, s.stripMetadata]);
}

export function updateModel(
  prev: SizeModel | undefined,
  settings: CompressSettings,
  res: Pick<CompressSuccess, "encodedSize" | "curve" | "keepIfBigger" | "blob">,
  kept: boolean,
): SizeModel {
  const key = settingsKey(settings);
  const base: SizeModel =
    prev && prev.key === key
      ? prev
      : { key, curve: null, anchors: [], keepIfBigger: res.keepIfBigger, keptSize: null };

  const anchors = [
    ...base.anchors.filter((a) => a.q !== settings.quality),
    { q: settings.quality, bytes: res.encodedSize },
  ].slice(-MAX_ANCHORS);

  return {
    key,
    curve: res.curve ?? base.curve,
    anchors,
    keepIfBigger: res.keepIfBigger,
    keptSize: kept ? res.blob.size : base.keptSize,
  };
}

/** Size on the curve at quality q, joining the measured points with straight lines. */
function curveAt(curve: SizePoint[], q: number): number {
  if (q <= curve[0].q) return curve[0].bytes;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1];
    const b = curve[i];
    if (q <= b.q) return a.bytes + ((q - a.q) / (b.q - a.q)) * (b.bytes - a.bytes);
  }
  return curve[curve.length - 1].bytes;
}

/** Best guess at the result size for these settings, or null if we can't tell yet. */
export function estimateSize(
  model: SizeModel | undefined,
  settings: CompressSettings,
  originalSize: number,
): Estimate | null {
  if (!model || model.key !== settingsKey(settings) || model.anchors.length === 0) {
    return null;
  }
  const q = settings.quality;
  const anchor = model.anchors.reduce((best, a) =>
    Math.abs(a.q - q) < Math.abs(best.q - q) ? a : best,
  );

  let size = anchor.bytes;
  if (model.curve) {
    const ratio = curveAt(model.curve, q) / curveAt(model.curve, anchor.q);
    if (Number.isFinite(ratio) && ratio > 0) size = anchor.bytes * ratio;
  }

  if (model.keepIfBigger && size >= originalSize) {
    return { size: model.keptSize ?? originalSize, kept: true };
  }
  return { size: Math.round(size), kept: false };
}
