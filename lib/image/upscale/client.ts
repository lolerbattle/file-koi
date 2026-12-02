import type {
  AiMethod,
  OutputType,
  UpscaleErrorCode,
  UpscaleMethod,
  UpscaleScale,
  UpscaleStage,
  WorkerRequest,
  WorkerResponse,
} from "./types";

export type UpscaleResult = {
  blob: Blob;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  backend: string;
};

export type UpscaleHandlers = {
  onStage: (stage: UpscaleStage) => void;
  onDownload: (loaded: number, total: number) => void;
  onProgress: (done: number, total: number) => void;
  onDone: (result: UpscaleResult) => void;
  onError: (error: UpscaleErrorCode) => void;
};

function spawn(): Worker {
  return new Worker(new URL("./upscale.worker.ts", import.meta.url), { type: "module" });
}

/**
 * One upscale in its own Web Worker. Cancelling stops the worker straight
 * away, even in the middle of the AI's work.
 */
export class UpscaleJob {
  private worker: Worker;
  private finished = false;

  constructor(file: File, method: UpscaleMethod, scale: UpscaleScale, private handlers: UpscaleHandlers) {
    this.worker = spawn();
    let heard = false;
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      heard = true;
      this.handle(event.data);
    };
    this.worker.onerror = (event) => {
      event.preventDefault();
      // Never started: its code couldn't be loaded, which happens offline if
      // this page was never fully loaded online. Otherwise it crashed,
      // almost always from running out of memory.
      this.fail(!heard && !navigator.onLine ? "model-unavailable" : "out-of-memory");
    };
    const request: WorkerRequest = { type: "upscale", file, method, scale };
    this.worker.postMessage(request);
  }

  private handle(msg: WorkerResponse) {
    switch (msg.type) {
      case "stage":
        this.handlers.onStage(msg.stage);
        break;
      case "download":
        this.handlers.onDownload(msg.loaded, msg.total);
        break;
      case "progress":
        this.handlers.onProgress(msg.done, msg.total);
        break;
      case "done":
        this.finished = true;
        this.handlers.onDone(msg);
        // The result is kept as a PNG, so the worker's memory can go now.
        this.worker.terminate();
        break;
      case "error":
        this.fail(msg.error);
        break;
    }
  }

  private fail(error: UpscaleErrorCode) {
    if (this.finished) return;
    this.finished = true;
    this.handlers.onError(error);
    this.worker.terminate();
  }

  /** Stop now (Cancel button, or replaced by a new upscale). */
  dispose() {
    this.finished = true;
    this.worker.terminate();
  }
}

/** Re-saves a finished PNG in another format, in a short-lived worker. */
export function reencode(blob: Blob, format: OutputType): Promise<Blob | null> {
  return new Promise((resolve) => {
    const worker = spawn();
    const finish = (out: Blob | null) => {
      worker.terminate();
      resolve(out);
    };
    worker.onmessage = (event: MessageEvent<WorkerResponse>) =>
      finish(event.data.type === "encoded" ? event.data.blob : null);
    worker.onerror = () => finish(null);
    const request: WorkerRequest = { type: "reencode", blob, format };
    worker.postMessage(request);
  });
}

/** Download an AI option's files ahead of time, so it works offline later. */
export function prepareOffline(
  method: AiMethod,
  onProgress: (loaded: number, total: number) => void,
): { done: Promise<boolean>; cancel: () => void } {
  const worker = spawn();
  let settle: (ok: boolean) => void = () => {};
  const done = new Promise<boolean>((resolve) => {
    settle = (ok) => {
      worker.terminate();
      resolve(ok);
    };
  });
  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const msg = event.data;
    if (msg.type === "download") onProgress(msg.loaded, msg.total);
    else if (msg.type === "prepared") settle(true);
    else if (msg.type === "error") settle(false);
  };
  worker.onerror = () => settle(false);
  const request: WorkerRequest = { type: "prepare", method };
  worker.postMessage(request);
  return { done, cancel: () => settle(false) };
}
