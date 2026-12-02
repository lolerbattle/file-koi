/**
 * The files each AI option needs, and saving them in the browser so they
 * work offline. Works on the page and inside Web Workers.
 *
 * Paths are relative to the site root, so a future desktop app that serves
 * the same files from disk needs no changes here.
 */
import type { AiMethod, UpscaleScale } from "./types";

const BASE = "/models";

export const QUICK_MODEL = (scale: UpscaleScale) => ({
  json: `${BASE}/esrgan-slim/x${scale}/model.json`,
  weights: `${BASE}/esrgan-slim/x${scale}/group1-shard1of1.bin`,
});

export const BEST_MODEL = `${BASE}/real-esrgan/realesr-general-x4v3.onnx`;
export const ORT_WASM = `${BASE}/onnxruntime/ort-wasm-simd-threaded.jsep.wasm`;

export const FILES: Record<AiMethod, string[]> = {
  "ai-quick": [
    QUICK_MODEL(2).json,
    QUICK_MODEL(2).weights,
    QUICK_MODEL(4).json,
    QUICK_MODEL(4).weights,
  ],
  "ai-best": [BEST_MODEL, ORT_WASM],
};

/** Rough one-time download for the person, including the code that runs it. */
export const DOWNLOAD_LABEL: Record<AiMethod, string> = {
  "ai-quick": "about 3 MB",
  "ai-best": "about 11 MB",
};

/** Bump to make every browser fetch fresh copies after the files change. */
const CACHE_NAME = "filemaster-upscale-models-v1";

export class ModelUnavailableError extends Error {
  constructor() {
    super("model-unavailable");
  }
}

function hasCacheStorage(): boolean {
  return typeof caches !== "undefined";
}

/** True if all of this option's files are saved on this device. */
export async function isSaved(method: AiMethod): Promise<boolean> {
  if (!hasCacheStorage()) return false;
  try {
    const cache = await caches.open(CACHE_NAME);
    const hits = await Promise.all(FILES[method].map((url) => cache.match(url)));
    return hits.every(Boolean);
  } catch {
    return false;
  }
}

/**
 * Gets a file from the device if it's been saved, otherwise downloads and
 * saves it. Throws ModelUnavailableError when offline and not saved.
 */
export async function getFile(
  url: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  let cache: Cache | null = null;
  if (hasCacheStorage()) {
    try {
      cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) return await hit.arrayBuffer();
    } catch {
      cache = null; // storage blocked (e.g. private mode): just download
    }
  }

  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new ModelUnavailableError();
  }
  if (!res.ok) throw new ModelUnavailableError();

  const total = Number(res.headers.get("Content-Length")) || 0;
  const buffer = await readAll(res, total, onProgress);

  if (cache) {
    try {
      await cache.put(
        url,
        new Response(buffer, {
          headers: { "Content-Type": res.headers.get("Content-Type") ?? "application/octet-stream" },
        }),
      );
    } catch {
      // Out of storage space: it still works this time, just not offline.
    }
  }
  return buffer;
}

async function readAll(
  res: Response,
  total: number,
  onProgress?: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  if (!res.body || !onProgress) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onProgress(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out.buffer;
}

/** Downloads several files, reporting combined progress. */
export async function getFiles(
  urls: string[],
  onProgress?: (loaded: number, total: number) => void,
): Promise<ArrayBuffer[]> {
  const loaded = new Array<number>(urls.length).fill(0);
  const totals = new Array<number>(urls.length).fill(0);
  const report = () =>
    onProgress?.(
      loaded.reduce((a, b) => a + b, 0),
      totals.reduce((a, b) => a + b, 0),
    );
  return Promise.all(
    urls.map((url, i) =>
      getFile(url, (l, t) => {
        loaded[i] = l;
        totals[i] = t;
        report();
      }),
    ),
  );
}
