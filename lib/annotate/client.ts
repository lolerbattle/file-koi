/**
 * Talks to Annotate's background worker. One worker for the whole visit
 * (owned here, not by a page, so switching tools never stops it).
 */
import type { WorkerRequest, WorkerResponse } from "./exportTypes";

type Pending = { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./annotate.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    pending.delete(e.data.id);
    p.resolve(e.data);
  };
  worker.onerror = () => {
    // The worker crashed (usually out of memory): fail everything waiting, start fresh next time.
    for (const p of pending.values()) p.reject(new Error("out-of-memory"));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;

export function ask(request: WithoutId<WorkerRequest>): Promise<WorkerResponse> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ ...request, id } as WorkerRequest);
  });
}

/** Stops the worker (e.g. a save that never finished). A fresh one starts next time. */
export function resetWorker(): void {
  for (const p of pending.values()) p.reject(new Error("stopped"));
  pending.clear();
  worker?.terminate();
  worker = null;
}
