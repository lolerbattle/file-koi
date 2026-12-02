/**
 * "Standard": the browser's best-quality resize, then gentle sharpening
 * ("unsharp mask") to win back some crispness. No AI, nothing to download.
 */

const AMOUNT = 0.6; // how strong the sharpening is
const STRIP = 256; // rows handled at a time (keeps memory low, gives progress)

/** Two passes of a box blur ≈ a soft Gaussian blur. */
function blur(src: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  const a = boxH(src, w, h, r);
  const b = boxV(a, w, h, r);
  return boxV(boxH(b, w, h, r), w, h, r);
}

function boxH(src: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const div = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let ch = 0; ch < 3; ch++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[row + Math.min(w - 1, Math.max(0, k)) * 4 + ch];
      for (let x = 0; x < w; x++) {
        out[row + x * 4 + ch] = sum / div;
        const add = Math.min(w - 1, x + r + 1);
        const sub = Math.max(0, x - r);
        sum += src[row + add * 4 + ch] - src[row + sub * 4 + ch];
      }
    }
  }
  return out;
}

function boxV(src: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const div = 2 * r + 1;
  const stride = w * 4;
  for (let x = 0; x < w; x++) {
    for (let ch = 0; ch < 3; ch++) {
      const col = x * 4 + ch;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[Math.min(h - 1, Math.max(0, k)) * stride + col];
      for (let y = 0; y < h; y++) {
        out[y * stride + col] = sum / div;
        const add = Math.min(h - 1, y + r + 1);
        const sub = Math.max(0, y - r);
        sum += src[add * stride + col] - src[sub * stride + col];
      }
    }
  }
  return out;
}

export async function upscaleStandard(
  bitmap: ImageBitmap,
  scale: number,
  ctx: OffscreenCanvasRenderingContext2D,
  onProgress: (done: number, total: number) => void,
): Promise<void> {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, W, H);

  // Blur radius grows with the enlargement, since edges get softer.
  const r = Math.max(1, Math.round(scale / 2));
  const margin = 3 * r; // three blur passes reach this far
  const total = Math.ceil(H / STRIP);
  // Untouched copies of the rows just above the current strip, so the
  // blur doesn't "see" pixels we've already sharpened.
  let carry: Uint8ClampedArray | null = null;

  for (let i = 0; i < total; i++) {
    const y0 = i * STRIP;
    const y1 = Math.min(H, y0 + STRIP);
    const top = Math.max(0, y0 - margin);
    const bottom = Math.min(H, y1 + margin);

    // Rows from y0 down are still untouched in the canvas; rows above come from `carry`.
    const fresh = ctx.getImageData(0, y0, W, bottom - y0).data;
    const above = y0 - top;
    const data = new Uint8ClampedArray(W * (bottom - top) * 4);
    if (above > 0 && carry) data.set(carry, 0);
    data.set(fresh, above * W * 4);

    const blurred = blur(data, W, bottom - top, r);
    const coreRows = y1 - y0;
    const out = new Uint8ClampedArray(fresh.subarray(0, coreRows * W * 4));
    const offset = above * W * 4;
    for (let p = 0; p < out.length; p += 4) {
      for (let ch = 0; ch < 3; ch++) {
        const v = data[offset + p + ch];
        out[p + ch] = v + AMOUNT * (v - blurred[offset + p + ch]);
      }
    }
    // Keep the untouched last rows of this strip for the next one.
    carry = fresh.slice((coreRows - Math.min(margin, coreRows)) * W * 4, coreRows * W * 4);
    ctx.putImageData(new ImageData(out, W, coreRows), 0, y0);

    onProgress(i + 1, total);
    // Let progress messages go out between strips.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
