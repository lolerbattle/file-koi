/**
 * Compress's work for this tab: the pictures, their results and the
 * settings, plus the workers and picture links behind them. Lives outside
 * the page so it survives moving to other tools and back (see
 * sessionStore.ts). Pictures still being compressed carry on meanwhile.
 */
import type { CompressPool } from "./compressPool";
import type { CompressErrorCode, CompressSettings, CompressSuccess } from "./compressTypes";
import type { SizeModel } from "./estimate";
import { createStore } from "./sessionStore";

export type CompressResult = CompressSuccess & { url: string; previewUrl?: string };

export type CompressItem = {
  id: string;
  file: File;
  /** "working" also covers waiting in the queue. */
  status: "working" | "done" | "error";
  originalUrl: string | null;
  result?: CompressResult;
  error?: CompressErrorCode;
  /** What we've learned about this picture's sizes, for instant estimates. */
  model?: SizeModel;
};

export type CompressSessionState = {
  items: CompressItem[];
  settings: CompressSettings;
  widthText: string;
  heightText: string;
  notice: string | null;
};

export const DEFAULT_COMPRESS_SETTINGS: CompressSettings = {
  quality: 0.7,
  maxWidth: null,
  maxHeight: null,
  format: "original",
  stripMetadata: true,
};

export const compressSession = createStore<CompressSessionState>({
  items: [],
  settings: DEFAULT_COMPRESS_SETTINGS,
  widthText: "",
  heightText: "",
  notice: null,
});

/** Behind-the-scenes parts that must outlive the page, too. */
export const compressRuntime = {
  pool: null as CompressPool | null,
  /** Original files by picture id. */
  files: new Map<string, File>(),
  /** Latest job per picture, so late answers from old settings are ignored. */
  tokens: new Map<string, number>(),
  /** Picture links by "id:original" / "id:result"; freed when replaced or removed. */
  urls: new Map<string, string[]>(),
  timer: null as ReturnType<typeof setTimeout> | null,
  tokenCounter: 0,
};
