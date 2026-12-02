import type {
  CompressRequest,
  CompressResponse,
  CompressSettings,
} from "./compressTypes";

type Job = {
  request: CompressRequest;
  resolve: (response: CompressResponse | null) => void;
};

type Slot = { worker: Worker; job: Job | null };

/**
 * Hands pictures to a small number of Web Workers, a couple at a time,
 * so dropping in 20 photos doesn't freeze the page or use too much memory.
 */
export class CompressPool {
  private slots: Slot[] = [];
  private queue: Job[] = [];
  private nextId = 1;
  private readonly size: number;

  constructor() {
    const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency : 2;
    this.size = Math.min(2, Math.max(1, (cores || 2) - 1));
  }

  /** Resolves with the result, or null if the job was cancelled. */
  run(file: File, settings: CompressSettings): Promise<CompressResponse | null> {
    return new Promise((resolve) => {
      this.queue.push({ request: { id: this.nextId++, file, settings }, resolve });
      this.pump();
    });
  }

  /** Drops everything still waiting (pictures already being worked on finish). */
  cancelQueued(): void {
    for (const job of this.queue.splice(0)) job.resolve(null);
  }

  /**
   * Stops everything: drops waiting pictures and stops workers that are
   * mid-way through an outdated picture, so the newest request starts
   * straight away. Fresh workers are started as needed.
   */
  cancelAll(): void {
    this.cancelQueued();
    const busy = this.slots.filter((s) => s.job !== null);
    this.slots = this.slots.filter((s) => s.job === null);
    for (const slot of busy) {
      slot.worker.terminate();
      slot.job?.resolve(null);
      slot.job = null;
    }
  }

  destroy(): void {
    this.cancelQueued();
    for (const slot of this.slots) {
      slot.worker.terminate();
      slot.job?.resolve(null);
    }
    this.slots = [];
  }

  private spawn(): Slot {
    const worker = new Worker(new URL("./compress.worker.ts", import.meta.url), {
      type: "module",
    });
    const slot: Slot = { worker, job: null };

    worker.onmessage = (event: MessageEvent<CompressResponse>) => {
      const job = slot.job;
      slot.job = null;
      job?.resolve(event.data);
      this.pump();
    };

    // The worker itself crashed (usually the picture was too big for the
    // device's memory). Report that picture and start a fresh worker.
    worker.onerror = (event) => {
      event.preventDefault();
      const job = slot.job;
      worker.terminate();
      this.slots = this.slots.filter((s) => s !== slot);
      job?.resolve({ id: job.request.id, ok: false, error: "out-of-memory" });
      this.pump();
    };

    this.slots.push(slot);
    return slot;
  }

  private pump(): void {
    while (this.queue.length > 0) {
      let slot = this.slots.find((s) => s.job === null);
      if (!slot && this.slots.length < this.size) slot = this.spawn();
      if (!slot) return;
      const job = this.queue.shift()!;
      slot.job = job;
      slot.worker.postMessage(job.request);
    }
  }
}
