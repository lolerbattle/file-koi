/**
 * A list of files being converted to one chosen format: images to another
 * image format or HTML, HTML pages to images, or MP4 videos to MP3. Files
 * are converted one at a time:
 * each large image can need hundreds of MB while it converts, so doing
 * several at once could crash the tab.
 *
 * Kept outside React so the queue can't be confused by re-renders; the
 * component reads it with useSyncExternalStore.
 */

import { convertToMp3 } from "./convert-audio";
import {
  HTML_TOO_LARGE,
  MAX_HTML_BYTES,
  htmlToImage,
  imageToHtml,
  inspectHtml,
  type HtmlInfo,
} from "./convert-html";
import {
  DEFAULT_QUALITY,
  assertNotTooLarge,
  convertImage,
  inspectImage,
  type ImageInfo,
} from "./convert-image";
import {
  ConversionError,
  canConvert,
  hasQuality,
  outputName,
  type OutputFormat,
} from "./formats";
import { NO_SOUND, inspectVideo, type VideoInfo } from "./mp4";

export const MAX_FILES = 50;

export type ItemStatus =
  | "idle" // no format chosen yet
  | "pending" // waiting its turn
  | "converting"
  | "done"
  | "skipped" // already in the chosen format, or can't become it
  | "failed";

export type ConvertedFile = {
  blob: Blob;
  url: string;
  name: string;
  format: OutputFormat;
  /** The quality it was made at; null for formats without one (PNG, MP3). */
  quality: number | null;
  /** Anything worth knowing about the result, e.g. a long page cut off. */
  note: string | null;
};

export type FileInfo = ImageInfo | VideoInfo | HtmlInfo;

export type BatchItem = {
  id: number;
  file: File;
  info: FileInfo;
  status: ItemStatus;
  /** Share of a conversion done so far (0–1), for those that report it. */
  progress: number | null;
  /** The latest finished conversion. Kept while a re-conversion runs. */
  result: ConvertedFile | null;
  /** Bumped whenever the item is queued again, so stale work is dropped. */
  job: number;
  /** Why the last conversion failed, if it did. */
  error: string | null;
};

/** A file that couldn't be added or converted, and why. */
export type FileProblem = {
  name: string;
  message: string;
  /** How many files this covers, when one message stands for several. */
  count?: number;
};

const UNREADABLE =
  "Not a PNG, JPEG, WebP, AVIF, HTML or MP4 file we can read. It may be damaged, or a different kind of file with the same ending.";
const UNEXPECTED = "Something went wrong converting this file. Please try again.";

/** What kind of file this really is, judged by its contents. */
async function inspectFile(file: File): Promise<FileInfo | null> {
  return (
    (await inspectImage(file)) ?? (await inspectVideo(file)) ?? (await inspectHtml(file))
  );
}

async function convertItem(
  { file, info }: BatchItem,
  target: OutputFormat,
  quality: number,
  signal: AbortSignal,
  onProgress: (done: number) => void,
): Promise<{ blob: Blob; note: string | null }> {
  const plain = (blob: Blob) => ({ blob, note: null });
  if (target === "mp3") return plain(await convertToMp3(file, { signal, onProgress }));
  // The checks below never fail, as unsuitable files are skipped instead of
  // queued (see canConvert), but TypeScript needs telling.
  if (info.format === "mp4") throw new Error("A video can only become MP3");
  if (target === "html") {
    if (info.format === "html") throw new Error("Already HTML");
    return plain(await imageToHtml(file, info));
  }
  if (info.format === "html") return htmlToImage(file, target, quality);
  return plain(await convertImage(file, info, target, quality));
}

export type BatchState = {
  items: readonly BatchItem[];
  target: OutputFormat | null;
  quality: number;
};

export function createBatch() {
  let state: BatchState = { items: [], target: null, quality: DEFAULT_QUALITY };
  const listeners = new Set<() => void>();
  const failureListeners = new Set<(problem: FileProblem) => void>();
  let nextId = 1;
  let running = false;
  // Bumped by clear(), so files still being read from an earlier drop
  // don't reappear after the list was emptied.
  let epoch = 0;
  let adding: Promise<void> = Promise.resolve();
  /** The conversion running now, so it can be stopped if its file goes. */
  let active: { id: number; job: number; controller: AbortController } | null = null;

  function setState(next: Partial<BatchState>) {
    state = { ...state, ...next };
    // Removed or re-queued while converting: stop, as the result would be
    // thrown away (matters for videos, which can take minutes).
    const running = active;
    if (running && !state.items.some((i) => i.id === running.id && i.job === running.job)) {
      running.controller.abort();
    }
    listeners.forEach((listener) => listener());
  }

  function release(item: BatchItem) {
    if (item.result) URL.revokeObjectURL(item.result.url);
  }

  /** The item reset for the current target, ready to (re)convert. */
  function requeue(item: BatchItem): BatchItem {
    const { target } = state;
    if (!target) return { ...item, status: "idle" };
    // A result in the same format stays visible until its replacement is
    // ready; a result in another format is no longer relevant.
    const convertible = canConvert(item.info.format, target);
    const keep = item.result?.format === target && convertible;
    if (!keep) release(item);
    return {
      ...item,
      status: convertible ? "pending" : "skipped",
      progress: null,
      result: keep ? item.result : null,
      job: item.job + 1,
    };
  }

  /** Applies a change to one item, unless it was removed or re-queued since. */
  function updateItem(id: number, job: number, change: (item: BatchItem) => BatchItem) {
    setState({
      items: state.items.map((item) =>
        item.id === id && item.job === job ? change(item) : item,
      ),
    });
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const next = state.items.find((item) => item.status === "pending");
        const { target, quality } = state;
        if (!next || !target) break;
        const { id, job } = next;
        const controller = new AbortController();
        active = { id, job, controller };
        updateItem(id, job, (item) => ({ ...item, status: "converting" }));

        let converted: { blob: Blob; note: string | null } | null = null;
        let error: string | null = null;
        try {
          converted = await convertItem(next, target, quality, controller.signal, (done) =>
            updateItem(id, job, (item) => ({ ...item, progress: done })),
          );
        } catch (err) {
          if (controller.signal.aborted) {
            // Stopped on purpose; dropped just below.
          } else if (err instanceof ConversionError) {
            error = err.message;
          } else {
            // Unexpected errors are logged so bugs don't go unnoticed.
            console.error(err);
            error = UNEXPECTED;
          }
        } finally {
          active = null;
        }

        const current = state.items.find((item) => item.id === id);
        // Removed, or settings changed while converting: drop this result.
        if (!current || current.job !== job) continue;
        release(current);
        // Report a failure once, not again on every re-conversion that
        // fails the same way (e.g. each move of the quality slider).
        if (error && error !== current.error) {
          const problem = { name: current.file.name, message: error };
          failureListeners.forEach((listener) => listener(problem));
        }
        updateItem(id, job, (item) => ({
          ...item,
          status: converted ? "done" : "failed",
          progress: null,
          error,
          result: converted && {
            blob: converted.blob,
            url: URL.createObjectURL(converted.blob),
            name: outputName(item.file.name, target),
            format: target,
            quality: hasQuality(target) ? quality : null,
            note: converted.note,
          },
        }));
      }
    } finally {
      running = false;
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    getSnapshot: () => state,

    /** Calls the listener whenever a file fails to convert. */
    onFailure(listener: (problem: FileProblem) => void) {
      failureListeners.add(listener);
      return () => {
        failureListeners.delete(listener);
      };
    },

    /**
     * Adds files in order. Files that aren't a readable PNG, JPEG, WebP, AVIF,
     * HTML or MP4, images or pages that are too large, videos with no sound,
     * and files that go past MAX_FILES are left out; the
     * returned promise resolves with what was left out and why.
     */
    add(files: File[]): Promise<FileProblem[]> {
      const startEpoch = epoch;
      const added = adding.then(async () => {
        const problems: FileProblem[] = [];
        for (const [index, file] of files.entries()) {
          if (epoch !== startEpoch) break;
          if (state.items.length >= MAX_FILES) {
            const extra = files.length - index;
            problems.push({
              name: extra === 1 ? file.name : `${extra} more files`,
              message: `Only ${MAX_FILES} files can be converted at a time. Clear some and add the rest after.`,
              count: extra,
            });
            break;
          }
          const info = await inspectFile(file).catch(() => null);
          if (epoch !== startEpoch) break;
          if (!info) {
            problems.push({ name: file.name, message: UNREADABLE });
            continue;
          }
          if (info.format === "mp4") {
            if (!info.hasSound) {
              problems.push({ name: file.name, message: NO_SOUND });
              continue;
            }
          } else if (info.format === "html") {
            if (file.size > MAX_HTML_BYTES) {
              problems.push({ name: file.name, message: HTML_TOO_LARGE });
              continue;
            }
          } else {
            try {
              assertNotTooLarge(info);
            } catch (err) {
              problems.push({ name: file.name, message: (err as Error).message });
              continue;
            }
          }
          const item = requeue({
            id: nextId++,
            file,
            info,
            status: "idle",
            progress: null,
            result: null,
            job: 0,
            error: null,
          });
          setState({ items: [...state.items, item] });
        }
        void run();
        return problems;
      });
      // Keep the chain going even if this add somehow fails.
      adding = added.then(
        () => undefined,
        () => undefined,
      );
      return added;
    },

    remove(id: number) {
      const item = state.items.find((i) => i.id === id);
      if (item) release(item);
      setState({ items: state.items.filter((i) => i.id !== id) });
    },

    /** Empties the list and forgets the chosen format. */
    clear() {
      epoch++;
      state.items.forEach(release);
      setState({ items: [], target: null });
    },

    /**
     * Converts everything to this format, at this quality. Choosing the
     * same settings again only retries failed files, so clicking MP3 twice
     * doesn't redo minutes of work.
     */
    convertAll(target: OutputFormat, quality: number) {
      const unchanged =
        target === state.target && (!hasQuality(target) || quality === state.quality);
      setState({ target, quality });
      setState({
        items: state.items.map((item) =>
          unchanged && item.status !== "failed" ? item : requeue(item),
        ),
      });
      void run();
    },

    /** Changes the quality, re-converting JPEG/WebP results to match. */
    setQuality(quality: number) {
      if (quality === state.quality) return;
      setState({ quality });
      if (state.target && hasQuality(state.target)) {
        setState({ items: state.items.map(requeue) });
        void run();
      }
    },
  };
}

export type Batch = ReturnType<typeof createBatch>;
