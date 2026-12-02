/**
 * MP4 → MP3, in a background worker (see mp3-worker.ts). Nothing is
 * uploaded: decoding and encoding happen on the user's device.
 */

import { ConversionError } from "./formats";
import type { FromWorker, ToWorker } from "./mp3-worker";

export function convertToMp3(
  file: File,
  {
    signal,
    onProgress,
  }: {
    /** Aborting stops the worker straight away. */
    signal: AbortSignal;
    /** Called with the share converted so far, 0–1. */
    onProgress: (done: number) => void;
  },
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    // A worker each time: a fresh one is cheap next to the conversion,
    // and stopping one (terminate) is the only way to cancel mid-file.
    const worker = new Worker(new URL("./mp3-worker.ts", import.meta.url), {
      type: "module",
    });
    const stop = () => {
      worker.terminate();
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      stop();
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort);

    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === "progress") {
        onProgress(data.done);
        return;
      }
      stop();
      if (data.type === "done") resolve(data.blob);
      else if (data.message) reject(new ConversionError(data.message));
      else reject(new Error("MP3 conversion failed unexpectedly; see the worker's log."));
    };
    worker.onerror = (event) => {
      stop();
      reject(new Error(`The MP3 worker couldn't run: ${event.message}`));
    };

    worker.postMessage({ file } satisfies ToWorker);
  });
}
