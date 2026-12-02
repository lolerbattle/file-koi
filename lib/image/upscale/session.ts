/**
 * Upscale's work for this tab: the picture, settings, progress and result.
 * Lives outside the page so it survives moving to other tools and back
 * (see ../sessionStore.ts). A running upscale keeps going meanwhile.
 */
import { createStore, LinkBank } from "../sessionStore";
import type { UpscaleJob, UpscaleResult } from "./client";
import type { UpscaleErrorCode, UpscaleMethod, UpscaleScale, UpscaleStage } from "./types";

export type Picture = { file: File; url: string; width: number; height: number };

export type Run =
  | { phase: "idle"; message?: string }
  | {
      phase: "running";
      stage: UpscaleStage;
      done: number;
      total: number;
      download: { loaded: number; total: number } | null;
      startedAt: number;
      enlargingSince: number | null;
    }
  | { phase: "done"; result: UpscaleResult; url: string; method: UpscaleMethod; scale: UpscaleScale; tookMs: number }
  | { phase: "error"; error: UpscaleErrorCode };

export type UpscaleSession = {
  picture: Picture | null;
  pictureError: string | null;
  scale: UpscaleScale;
  method: UpscaleMethod;
  run: Run;
};

export const upscaleSession = createStore<UpscaleSession>({
  picture: null,
  pictureError: null,
  scale: 2,
  method: "standard",
  run: { phase: "idle" },
});

/** Links to this tool's pictures; freed only when they're replaced or cleared. */
export const upscaleLinks = new LinkBank();

let job: UpscaleJob | null = null;

/** The running upscale, if any (replacing it stops the old one). */
export function setUpscaleJob(next: UpscaleJob | null): void {
  if (job && job !== next) job.dispose();
  job = next;
}

/** Throws away the result (and stops any running upscale). Keeps the picture. */
export function clearUpscaleResult(): void {
  setUpscaleJob(null);
  const { run } = upscaleSession.get();
  if (run.phase === "done") upscaleLinks.drop(run.url);
  upscaleSession.set((s) => ({ ...s, run: { phase: "idle" } }));
}

/** "Start over": forget the picture and the result. Settings are kept. */
export function clearUpscaleSession(): void {
  setUpscaleJob(null);
  upscaleLinks.dropAll();
  upscaleSession.set((s) => ({ ...s, picture: null, pictureError: null, run: { phase: "idle" } }));
}
