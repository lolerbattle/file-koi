/**
 * "AI – Best": Real-ESRGAN (realesr-general-x4v3), run with ONNX Runtime
 * on the graphics chip (WebGPU), or the processor (WebAssembly) if needed.
 * The model always makes things 4x bigger; for 2x we shrink its result.
 */
import * as ort from "onnxruntime-web";
import { BEST_MODEL, getFiles, ORT_WASM } from "../modelFiles";
import type { TileModel } from "../tiling";

type GpuNavigator = { gpu?: { requestAdapter(): Promise<unknown> } };

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as unknown as GpuNavigator).gpu;
  if (!gpu) return false;
  try {
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

export async function createBest(
  onDownload: (loaded: number, total: number) => void,
): Promise<TileModel & { backend: string }> {
  const [modelBuf, wasmBuf] = await getFiles([BEST_MODEL, ORT_WASM], onDownload);

  // Hand ONNX Runtime its engine ourselves (from the offline cache), so it
  // never needs to fetch anything from the network.
  ort.env.wasm.wasmBinary = wasmBuf;
  // Multi-threading needs special page headers we don't set; use one thread.
  ort.env.wasm.numThreads = self.crossOriginIsolated ? 0 : 1;
  ort.env.logLevel = "error";

  const model = new Uint8Array(modelBuf);
  let session: ort.InferenceSession | null = null;
  let backend = "wasm";
  if (await hasWebGpu()) {
    try {
      session = await ort.InferenceSession.create(model, { executionProviders: ["webgpu"] });
      backend = "webgpu";
    } catch {
      session = null;
    }
  }
  session ??= await ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
  const s = session;

  return {
    backend,
    scale: 4,
    tile: backend === "webgpu" ? 192 : 64,
    pad: 12,
    async run(rgba, w, h) {
      // Model wants colour planes (all red, then green, then blue), values 0–1.
      const plane = w * h;
      const input = new Float32Array(3 * plane);
      for (let i = 0; i < plane; i++) {
        input[i] = rgba[i * 4] / 255;
        input[plane + i] = rgba[i * 4 + 1] / 255;
        input[2 * plane + i] = rgba[i * 4 + 2] / 255;
      }
      const tensor = new ort.Tensor("float32", input, [1, 3, h, w]);
      const { output } = await s.run({ input: tensor });
      const data = output.data as Float32Array;
      tensor.dispose();

      const outPlane = w * 4 * h * 4;
      const out = new Uint8ClampedArray(outPlane * 4);
      for (let i = 0; i < outPlane; i++) {
        out[i * 4] = data[i] * 255 + 0.5;
        out[i * 4 + 1] = data[outPlane + i] * 255 + 0.5;
        out[i * 4 + 2] = data[2 * outPlane + i] * 255 + 0.5;
        out[i * 4 + 3] = 255;
      }
      output.dispose();
      return out;
    },
  };
}
