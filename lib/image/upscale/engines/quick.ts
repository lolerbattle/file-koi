/**
 * "AI – Quick": a small ESRGAN model (UpscalerJS "esrgan-slim") run with
 * TensorFlow.js on the graphics chip (WebGL), or the processor if needed.
 */
import * as tf from "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-backend-cpu";
import "@tensorflow/tfjs-backend-webgl";
import { loadLayersModel } from "@tensorflow/tfjs-layers";
import { getFiles, QUICK_MODEL } from "../modelFiles";
import type { TileModel } from "../tiling";
import type { UpscaleScale } from "../types";

type ModelJson = {
  modelTopology: object;
  format?: string;
  generatedBy?: string;
  convertedBy?: string;
  weightsManifest: { weights: tf.io.WeightsManifestEntry[] }[];
};

export async function createQuick(
  scale: UpscaleScale,
  onDownload: (loaded: number, total: number) => void,
): Promise<TileModel & { backend: string }> {
  const { json, weights } = QUICK_MODEL(scale);
  const [jsonBuf, weightBuf] = await getFiles([json, weights], onDownload);

  let backend = "webgl";
  try {
    if (!(await tf.setBackend("webgl"))) throw new Error("no webgl");
    await tf.ready();
  } catch {
    await tf.setBackend("cpu");
    await tf.ready();
    backend = "cpu";
  }

  const manifest = JSON.parse(new TextDecoder().decode(jsonBuf)) as ModelJson;
  const model = await loadLayersModel(
    tf.io.fromMemory({
      modelTopology: manifest.modelTopology,
      weightSpecs: manifest.weightsManifest[0].weights,
      weightData: weightBuf,
      format: manifest.format,
      generatedBy: manifest.generatedBy,
      convertedBy: manifest.convertedBy,
    }),
  );

  return {
    backend,
    scale,
    tile: backend === "webgl" ? 128 : 64,
    pad: 8,
    async run(rgba, w, h) {
      const result = tf.tidy(() => {
        const pixels = tf.browser.fromPixels(new ImageData(rgba, w, h), 3);
        const input = tf.expandDims(tf.cast(pixels, "float32"), 0); // model expects 0–255
        const output = model.predict(input) as tf.Tensor4D;
        return tf.squeeze(tf.clipByValue(output, 0, 255), [0]);
      });
      const data = await result.data();
      result.dispose();

      const count = w * scale * h * scale;
      const out = new Uint8ClampedArray(count * 4);
      for (let i = 0; i < count; i++) {
        out[i * 4] = data[i * 3];
        out[i * 4 + 1] = data[i * 3 + 1];
        out[i * 4 + 2] = data[i * 3 + 2];
        out[i * 4 + 3] = 255;
      }
      return out;
    },
  };
}
