import type { CropErrorCode, CropRequest, CropResponse } from "./types";

type Opened = Extract<CropResponse, { type: "opened" }>;
type Rendered = Extract<CropResponse, { type: "rendered" }>;
type RenderArgs = Omit<Extract<CropRequest, { type: "render" }>, "type">;

export class CropFailure extends Error {
  constructor(public code: CropErrorCode) {
    super(code);
  }
}

/** Talks to the crop worker, one request at a time. */
export class CropSession {
  private worker = new Worker(new URL("./crop.worker.ts", import.meta.url), { type: "module" });
  private pending: { resolve: (r: CropResponse) => void } | null = null;

  constructor() {
    this.worker.onmessage = (e: MessageEvent<CropResponse>) => {
      const p = this.pending;
      this.pending = null;
      p?.resolve(e.data);
    };
    this.worker.onerror = (e) => {
      // The worker crashed: nearly always the picture was too big for memory.
      e.preventDefault();
      const p = this.pending;
      this.pending = null;
      p?.resolve({ type: "error", error: "out-of-memory" });
    };
  }

  private ask(request: CropRequest): Promise<CropResponse> {
    return new Promise((resolve) => {
      this.pending = { resolve };
      this.worker.postMessage(request);
    });
  }

  async open(file: File): Promise<Opened> {
    const res = await this.ask({ type: "open", file });
    if (res.type === "error") throw new CropFailure(res.error);
    if (res.type !== "opened") throw new CropFailure("broken");
    return res;
  }

  async render(args: RenderArgs): Promise<Rendered> {
    const res = await this.ask({ type: "render", ...args });
    if (res.type === "error") throw new CropFailure(res.error);
    if (res.type !== "rendered") throw new CropFailure("broken");
    return res;
  }

  dispose() {
    this.worker.terminate();
  }
}
