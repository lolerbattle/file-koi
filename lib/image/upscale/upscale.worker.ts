/**
 * Web Worker that enlarges one picture, off the main thread, so the page
 * never freezes. Cancelling = the page stops this worker outright.
 */
import type { Bytes } from "../bytes";
import { SNIFF_BYTES, sniffImage } from "../sniff";
import { checkSize } from "./limits";
import { FILES, isSaved, getFiles, ModelUnavailableError } from "./modelFiles";
import { upscaleTiled } from "./tiling";
import type { UpscaleErrorCode, WorkerRequest, WorkerResponse } from "./types";

const post = (msg: WorkerResponse) => self.postMessage(msg);

class UpscaleError extends Error {
  constructor(public code: UpscaleErrorCode) {
    super(code);
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === "reencode") {
      const bitmap = await createImageBitmap(msg.blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new UpscaleError("out-of-memory");
      if (msg.format === "jpeg") {
        // JPG can't be see-through: put the picture on white first, not black.
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const type = msg.format === "png" ? "image/png" : "image/jpeg";
      const blob = await canvas.convertToBlob({ type, quality: 0.92 });
      post({ type: "encoded", blob, format: msg.format });
    } else if (msg.type === "prepare") {
      await getFiles(FILES[msg.method], (loaded, total) => post({ type: "download", loaded, total }));
      // Load the engine code too, so it's in the browser's cache for offline use.
      if (msg.method === "ai-quick") await import("./engines/quick");
      else await import("./engines/best");
      post({ type: "prepared" });
    } else {
      await upscale(msg.file, msg.method, msg.scale);
    }
  } catch (err) {
    post({ type: "error", error: classify(err), detail: err instanceof Error ? err.message : String(err) });
  }
};

function classify(err: unknown): UpscaleErrorCode {
  if (err instanceof UpscaleError) return err.code;
  if (err instanceof ModelUnavailableError) return "model-unavailable";
  if (err instanceof RangeError) return "out-of-memory";
  const m = err instanceof Error ? err.message.toLowerCase() : "";
  if (m.includes("memory") || m.includes("allocat") || m.includes("oom")) return "out-of-memory";
  return "failed";
}

async function upscale(
  file: File,
  method: "standard" | "ai-quick" | "ai-best",
  scale: 2 | 4,
): Promise<void> {
  const head: Bytes = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const sniffed = sniffImage(head);
  if (!sniffed || sniffed.kind === "heic") throw new UpscaleError("not-image");
  if (sniffed.width && sniffed.height && checkSize(sniffed.width, sniffed.height, scale).level === "too-big") {
    throw new UpscaleError("too-big");
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new UpscaleError("broken");
  }

  try {
    const W = bitmap.width;
    const H = bitmap.height;
    if (checkSize(W, H, scale).level === "too-big") throw new UpscaleError("too-big");

    const out = new OffscreenCanvas(W * scale, H * scale);
    const ctx = out.getContext("2d");
    if (!ctx) throw new UpscaleError("out-of-memory");
    const onProgress = (done: number, total: number) => post({ type: "progress", done, total });
    let backend = "canvas";

    if (method === "standard") {
      post({ type: "stage", stage: "enlarging" });
      const { upscaleStandard } = await import("./engines/standard");
      await upscaleStandard(bitmap, scale, ctx, onProgress);
    } else {
      if (!(await isSaved(method))) post({ type: "stage", stage: "downloading" });
      const onDownload = (loaded: number, total: number) => post({ type: "download", loaded, total });

      // Read the original pixels once.
      const src = new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true });
      if (!src) throw new UpscaleError("out-of-memory");
      src.drawImage(bitmap, 0, 0);
      const pixels = src.getImageData(0, 0, W, H);

      let model;
      if (method === "ai-quick") {
        const { createQuick } = await import("./engines/quick");
        model = await createQuick(scale, onDownload);
      } else {
        const { createBest } = await import("./engines/best");
        model = await createBest(onDownload);
      }
      post({ type: "stage", stage: "starting" });
      backend = model.backend;

      post({ type: "stage", stage: "enlarging" });
      await upscaleTiled(pixels, model, scale, ctx, onProgress);

      // AI models only handle colour. Bring back see-through areas from a
      // standard enlargement of the original.
      if (hasTransparency(pixels.data)) {
        ctx.globalCompositeOperation = "destination-in";
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(bitmap, 0, 0, W * scale, H * scale);
        ctx.globalCompositeOperation = "source-over";
      }
    }

    post({ type: "stage", stage: "finishing" });
    const blob = await out.convertToBlob({ type: "image/png" });
    post({
      type: "done",
      blob,
      width: out.width,
      height: out.height,
      originalWidth: W,
      originalHeight: H,
      backend,
    });
  } finally {
    bitmap.close();
  }
}

function hasTransparency(data: Uint8ClampedArray): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}
