/**
 * Crop's work for this tab: the picture, edit history, save options and
 * preview result, plus the worker holding the full-size picture. Lives
 * outside the page so it survives moving to other tools and back (see
 * ../sessionStore.ts).
 */
import { createStore, LinkBank } from "../sessionStore";
import { CropSession } from "./client";
import type { EditState } from "./editState";
import type { CropFormat, CropNote } from "./types";

export type AspectId = "free" | "original" | "1:1" | "4:5" | "16:9" | "9:16" | "4:3" | "3:2" | "custom";

export type Snapshot = { edit: EditState; aspect: AspectId; custom: { w: number; h: number } | null };
export type History = { past: Snapshot[]; present: Snapshot; future: Snapshot[]; group?: string; at?: number };

export type CropPicture = { file: File; preview: ImageBitmap; width: number; height: number; hasAlpha: boolean };
export type CropResult = { blob: Blob; url: string; ext: string; width: number; height: number; notes: CropNote[] };

export type CropSessionState = {
  picture: CropPicture | null;
  history: History | null;
  customText: { w: string; h: string };
  format: CropFormat;
  strip: boolean;
  phase: "edit" | "rendering" | "preview";
  result: CropResult | null;
  error: string | null;
};

export const cropSession = createStore<CropSessionState>({
  picture: null,
  history: null,
  customText: { w: "", h: "" },
  format: "original",
  strip: true,
  phase: "edit",
  result: null,
  error: null,
});

export const cropLinks = new LinkBank();

let worker: CropSession | null = null;

/** The worker holding the full-size picture (made on first use). */
export function cropWorker(): CropSession {
  worker ??= new CropSession();
  return worker;
}

/** Was the full-size picture loaded into the current worker? */
let loadedFile: File | null = null;
export function markLoaded(file: File | null): void {
  loadedFile = file;
}
export function isLoaded(file: File): boolean {
  return !!worker && loadedFile === file;
}

/** Throws away the preview result. */
export function clearCropResult(): void {
  const { result } = cropSession.get();
  if (result) cropLinks.drop(result.url);
  cropSession.set((s) => ({ ...s, result: null, phase: s.phase === "preview" ? "edit" : s.phase }));
}

/** "Start over": forget the picture, edits and result. Save options are kept. */
export function clearCropSession(): void {
  worker?.dispose();
  worker = null;
  loadedFile = null;
  cropLinks.dropAll();
  cropSession.get().picture?.preview.close();
  cropSession.set((s) => ({ ...s, picture: null, history: null, result: null, phase: "edit", error: null }));
}
