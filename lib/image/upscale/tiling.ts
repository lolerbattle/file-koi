/**
 * Runs an AI model over a picture piece by piece ("tiles"), so big
 * pictures fit in memory and we can report progress after each piece.
 *
 * Each tile is processed with a margin of real neighbouring pixels
 * around it, and only the middle is kept, so there are no visible seams.
 */

export type TileModel = {
  /** How many times bigger the model makes things (its own fixed factor). */
  scale: number;
  /** Size of the kept middle part of each tile, in input pixels. */
  tile: number;
  /** Extra pixels around each tile so its edges look right. */
  pad: number;
  /** Takes RGBA pixels (w×h) and returns RGBA pixels (w·scale × h·scale). */
  run(rgba: Uint8ClampedArray<ArrayBuffer>, w: number, h: number): Promise<Uint8ClampedArray<ArrayBuffer>>;
};

function extract(src: ImageData, x: number, y: number, w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(w * h * 4);
  const stride = src.width * 4;
  for (let row = 0; row < h; row++) {
    const start = (y + row) * stride + x * 4;
    out.set(src.data.subarray(start, start + w * 4), row * w * 4);
  }
  return out;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export async function upscaleTiled(
  src: ImageData,
  model: TileModel,
  outScale: number,
  out: OffscreenCanvasRenderingContext2D,
  onTile: (done: number, total: number) => void,
): Promise<void> {
  const { width: W, height: H } = src;
  const s = model.scale;
  // Every tile window has the same size (shifted inwards at the edges), so
  // GPU engines don't have to re-plan their work for odd-sized pieces.
  const ww = Math.min(W, model.tile + 2 * model.pad);
  const wh = Math.min(H, model.tile + 2 * model.pad);
  const cols = Math.ceil(W / model.tile);
  const rows = Math.ceil(H / model.tile);
  const total = cols * rows;

  // Used when the model's factor differs from what was asked (4x model → 2x result).
  const f = outScale / s;
  const big = f !== 1 ? new OffscreenCanvas(ww * s, wh * s) : null;
  const small = f !== 1 ? new OffscreenCanvas(Math.round(ww * outScale), Math.round(wh * outScale)) : null;
  const smallCtx = small?.getContext("2d") ?? null;
  if (smallCtx) smallCtx.imageSmoothingQuality = "high";

  let done = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = c * model.tile;
      const y0 = r * model.tile;
      const x1 = Math.min(W, x0 + model.tile);
      const y1 = Math.min(H, y0 + model.tile);
      const wx = clamp(x0 - model.pad, 0, W - ww);
      const wy = clamp(y0 - model.pad, 0, H - wh);

      const up = await model.run(extract(src, wx, wy, ww, wh), ww, wh);
      const img = new ImageData(up, ww * s, wh * s);

      if (!big || !smallCtx || !small) {
        const sx = (x0 - wx) * s;
        const sy = (y0 - wy) * s;
        out.putImageData(img, x0 * s - sx, y0 * s - sy, sx, sy, (x1 - x0) * s, (y1 - y0) * s);
      } else {
        // Shrink the whole window first, then copy its middle 1:1 (no seams).
        big.getContext("2d")!.putImageData(img, 0, 0);
        smallCtx.clearRect(0, 0, small.width, small.height);
        smallCtx.drawImage(big, 0, 0, small.width, small.height);
        const sx = (x0 - wx) * outScale;
        const sy = (y0 - wy) * outScale;
        const sw = (x1 - x0) * outScale;
        const sh = (y1 - y0) * outScale;
        out.drawImage(small, sx, sy, sw, sh, x0 * outScale, y0 * outScale, sw, sh);
      }

      done++;
      onTile(done, total);
    }
  }
}
