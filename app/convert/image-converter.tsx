"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import Dropzone, {
  DEFAULT_MAX_BYTES,
  formatLimit,
  type RejectedFile,
} from "@/components/Dropzone";
import { CloseIcon, FileIcon } from "@/components/icons";
import { formatBytes } from "@/lib/format";
import { MAX_FILES, createBatch, type BatchItem, type FileProblem } from "./batch";
import {
  DEFAULT_QUALITY,
  MAX_QUALITY,
  MIN_QUALITY,
  formatDimensions,
} from "./convert-image";
import {
  FORMATS,
  OUTPUT_FORMATS,
  canConvert,
  hasQuality,
  isVideo,
  type OutputFormat,
} from "./formats";
import { formatDuration } from "./mp4";
import ProblemToast, { type Problem } from "./problem-toast";
import { createZip, uniqueNames, zipFits } from "./zip";

const MAX_LABEL = formatLimit(DEFAULT_MAX_BYTES);

function rejectionMessage({ file, reason }: RejectedFile): string {
  return reason === "size"
    ? `This file is ${formatBytes(file.size)}, which is over the ${MAX_LABEL} limit. Try a smaller copy.`
    : "Not a PNG, JPEG, WebP, AVIF, HTML or MP4 file. Only these types can be converted here.";
}

/** Why a file was left out of the conversion, e.g. "Already PNG". */
function skipReason(item: BatchItem, target: OutputFormat): string {
  if (item.info.format === target) return `Already ${FORMATS[target].label}`;
  return target === "mp3" ? "Not a video" : "Not an image";
}

/** Static class names, so Tailwind can find them. */
const GRID_COLUMNS: Record<number, string> = {
  4: "grid-cols-2 sm:grid-cols-4",
  5: "grid-cols-2 sm:grid-cols-5",
};

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

let nextProblemId = 1;

/** How long the slider must sit still before images are re-converted. */
const RECONVERT_DELAY_MS = 400;

const ZIP_NAME = "converted-files.zip";

export default function ImageConverter() {
  const [batch] = useState(createBatch);
  const { items, target } = useSyncExternalStore(
    batch.subscribe,
    batch.getSnapshot,
    batch.getSnapshot,
  );
  // The slider's position; handed to the batch once it settles.
  const [quality, setQuality] = useState(DEFAULT_QUALITY);
  const [zipping, setZipping] = useState(false);
  const [problems, setProblems] = useState<Problem[]>([]);
  const qualityTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const qualityId = useId();
  const qualityHintId = useId();

  // Stable, so the toast's auto-close timer isn't restarted by every
  // progress update while a batch converts.
  const dismissProblems = useCallback((lastShownId: number) => {
    setProblems((current) => current.filter((p) => p.id > lastShownId));
  }, []);

  /** Adds to the toast (showing it if needed). */
  function report(kind: Problem["kind"], found: FileProblem[]) {
    if (found.length === 0) return;
    setProblems((current) => [
      ...current,
      ...found.map((p) => ({ ...p, kind, id: nextProblemId++ })),
    ]);
  }

  // Conversion failures arrive while the batch runs.
  useEffect(
    () => batch.onFailure((problem) => report("convert", [problem])),
    [batch],
  );

  // Leaving the page: stop pending work and free the converted files.
  useEffect(
    () => () => {
      clearTimeout(qualityTimer.current);
      batch.clear();
    },
    [batch],
  );

  function handleReject(rejected: RejectedFile[]) {
    report(
      "add",
      rejected.map((r) => ({ name: r.file.name, message: rejectionMessage(r) })),
    );
  }

  async function handleFiles(files: File[]) {
    report("add", await batch.add(files));
  }

  function handleQualityChange(value: number) {
    setQuality(value);
    clearTimeout(qualityTimer.current);
    qualityTimer.current = setTimeout(
      () => batch.setQuality(value),
      RECONVERT_DELAY_MS,
    );
  }

  function handleConvert(format: OutputFormat) {
    // Use the slider's current position, even if it hasn't settled yet.
    clearTimeout(qualityTimer.current);
    batch.convertAll(format, quality);
  }

  const busy = items.some(
    (i) => i.status === "pending" || i.status === "converting",
  );
  const converted = items.filter((i) => i.status === "done" && i.result);
  const queued = items.filter((i) => i.status !== "idle" && i.status !== "skipped");
  const finished = items.filter((i) => i.status === "done" || i.status === "failed");
  const failed = items.filter((i) => i.status === "failed").length;

  // Offer every format at least one file can be converted to. All PNGs get
  // JPEG, WebP and HTML; HTML pages get the three image formats; MP3
  // appears once there's a video.
  const targets = OUTPUT_FORMATS.filter((f) =>
    items.some((i) => canConvert(i.info.format, f)),
  );
  // Quality only applies when making images, so it's hidden for MP3 and
  // HTML, and when the list holds only videos.
  const canMakeImages = items.some((i) => !isVideo(i.info.format));
  const showQuality = canMakeImages && target !== "mp3" && target !== "html";
  const qualityOff = target !== null && !hasQuality(target);

  const zipEntries = converted.map((i) => ({
    name: i.result!.name,
    size: i.result!.blob.size,
  }));
  const zipOk = zipFits(zipEntries);

  async function downloadZip() {
    setZipping(true);
    try {
      const names = uniqueNames(converted.map((i) => i.result!.name));
      const zip = await createZip(
        converted.map((i, n) => ({ name: names[n], blob: i.result!.blob })),
      );
      const url = URL.createObjectURL(zip);
      const link = document.createElement("a");
      link.href = url;
      link.download = ZIP_NAME;
      document.body.append(link);
      link.click();
      link.remove();
      // The download starts asynchronously; give it time before freeing.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      console.error(err);
      report("zip", [
        {
          name: ZIP_NAME,
          message: "Something went wrong creating the zip. Please try again, or download the files one by one.",
        },
      ]);
    } finally {
      setZipping(false);
    }
  }

  let summary = "";
  if (busy) {
    summary = `Converting… ${finished.length} of ${queued.length} done`;
  } else if (target) {
    const parts = [`${converted.length} converted`];
    // e.g. "2 already PNG · 1 not an image"
    const skipped = items.filter((i) => i.status === "skipped");
    const already = skipped.filter((i) => i.info.format === target).length;
    const wrongKind = skipped.length - already;
    if (already) parts.push(`${already} already ${FORMATS[target].label}`);
    if (wrongKind) {
      parts.push(
        target === "mp3"
          ? plural(wrongKind, "not a video", "not videos")
          : plural(wrongKind, "not an image", "not images"),
      );
    }
    if (failed) parts.push(`${failed} couldn't be converted`);
    summary = parts.join(" · ");
  }

  return (
    <>
      {/* Outside the spaced stack below: the stack's gaps are margins,
          which would shift this fixed-position toast up the screen. */}
      <ProblemToast problems={problems} onDismiss={dismissProblems} />
      <div className="space-y-6">
        <Dropzone
          accepted={["png", "jpg", "webp", "avif", "html", "mp4"]}
          multiple
          showErrors={false}
          onReject={handleReject}
          onFiles={handleFiles}
        />

        {items.length > 0 && (
          <div className="rounded-3xl border border-zinc-200 bg-white p-6 text-left shadow-[0_20px_50px_-30px_rgba(24,24,27,0.25)] sm:p-8">
            <p className="text-sm font-medium text-zinc-900">
              {items.length > 1 ? "Convert all to" : "Convert to"}
            </p>
            <div
              className={`mt-3 grid gap-3 ${
                GRID_COLUMNS[targets.length] ?? "sm:grid-cols-3"
              }`}
            >
              {targets.map((format) => (
                <button
                  key={format}
                  type="button"
                  onClick={() => handleConvert(format)}
                  aria-pressed={target === format}
                  className={`rounded-2xl border px-4 py-3 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    target === format
                      ? "border-accent bg-accent-soft/40 text-accent-strong"
                      : "border-zinc-200 text-zinc-900 hover:border-zinc-300"
                  }`}
                >
                  {FORMATS[format].label}
                </button>
              ))}
            </div>

            {showQuality && (
              <div className={`mt-6 transition ${qualityOff ? "opacity-50" : ""}`}>
                <div className="flex items-baseline justify-between">
                  <label htmlFor={qualityId} className="text-sm font-medium text-zinc-900">
                    Quality
                  </label>
                  <output
                    htmlFor={qualityId}
                    className="text-sm font-medium tabular-nums text-zinc-900"
                  >
                    {quality}
                  </output>
                </div>
                <input
                  id={qualityId}
                  type="range"
                  min={MIN_QUALITY}
                  max={MAX_QUALITY}
                  step={1}
                  value={quality}
                  disabled={qualityOff}
                  onChange={(e) => handleQualityChange(Number(e.target.value))}
                  aria-describedby={qualityHintId}
                  className="mt-3 w-full cursor-pointer accent-accent disabled:cursor-not-allowed"
                />
                <div
                  aria-hidden="true"
                  className="mt-1 flex justify-between text-xs text-zinc-400"
                >
                  <span>Smaller file</span>
                  <span>Best quality</span>
                </div>
                <p id={qualityHintId} className="mt-2 text-xs text-zinc-500">
                  {qualityOff
                    ? "Not used for PNG, which is always lossless."
                    : "Applies to JPEG and WebP. PNG is always lossless."}
                </p>
              </div>
            )}

            <div className="mt-6 flex items-baseline justify-between border-t border-zinc-100 pt-5">
              <p className="text-sm font-medium text-zinc-900">
                {items.length} {items.length === 1 ? "file" : "files"}
                {items.length >= MAX_FILES && (
                  <span className="font-normal text-zinc-500">
                    {" "}
                    · limit of {MAX_FILES} reached
                  </span>
                )}
              </p>
              <button
                type="button"
                onClick={() => batch.clear()}
                className="text-sm text-zinc-500 transition hover:text-zinc-900"
              >
                Clear all
              </button>
            </div>
            <ul className="mt-2 divide-y divide-zinc-100">
              {items.map((item) => (
                <FileRow
                  key={item.id}
                  item={item}
                  target={target}
                  onRemove={() => batch.remove(item.id)}
                />
              ))}
            </ul>

            {(summary || converted.length >= 2) && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-5">
                <p aria-live="polite" className="text-sm text-zinc-500">
                  {summary}
                </p>
                {converted.length >= 2 && (
                  <button
                    type="button"
                    onClick={downloadZip}
                    disabled={busy || zipping || !zipOk}
                    className="rounded-full bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {zipping
                      ? "Preparing zip…"
                      : !zipOk
                        ? "Too large for one zip"
                        : `Download all as .zip (${converted.length} files)`}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function FileRow({
  item,
  target,
  onRemove,
}: {
  item: BatchItem;
  target: OutputFormat | null;
  onRemove: () => void;
}) {
  const { file, info, status, result, progress } = item;
  const updating = (status === "pending" || status === "converting") && result !== null;

  let state: ReactNode = null;
  if (result && (status === "done" || updating)) {
    const details = [
      result.quality !== null && `quality ${result.quality}`,
      result.note,
      updating ? "Updating…" : formatBytes(result.blob.size),
    ].filter(Boolean);
    state = (
      <div className={`flex items-center gap-3 ${updating ? "opacity-60" : ""}`}>
        <div className="min-w-0 text-right">
          <p className="max-w-48 truncate text-sm text-zinc-900">{result.name}</p>
          <p className="text-xs text-zinc-500">{details.join(" · ")}</p>
        </div>
        {/* While re-converting, the old file isn't offered, to avoid
            downloading the previous quality by mistake. */}
        <a
          href={updating ? undefined : result.url}
          download={result.name}
          aria-disabled={updating}
          aria-label={`Download ${result.name}`}
          className={`rounded-full bg-zinc-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            updating ? "pointer-events-none" : ""
          }`}
        >
          Download
        </a>
      </div>
    );
  } else if (status === "pending" || status === "converting") {
    state = (
      <span className="text-sm text-zinc-500">
        {status === "pending"
          ? "Waiting…"
          : progress !== null
            ? `Converting… ${Math.floor(progress * 100)}%`
            : "Converting…"}
      </span>
    );
  } else if (status === "skipped" && target) {
    state = (
      <span className="text-sm text-zinc-400">
        {skipReason(item, target)}, skipped
      </span>
    );
  } else if (status === "failed") {
    state = (
      <span title={item.error ?? undefined} className="text-sm text-zinc-400">
        Couldn&apos;t convert
      </span>
    );
  }

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-zinc-600">
        <FileIcon className="size-4" />
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="truncate text-sm font-medium text-zinc-900">{file.name}</p>
        <p className="text-xs text-zinc-500">
          {[
            FORMATS[info.format].label,
            info.format === "mp4"
              ? info.duration !== null && formatDuration(info.duration)
              : info.format !== "html" && formatDimensions(info.width, info.height),
            formatBytes(file.size),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <div className="flex items-center gap-3">
        {state}
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${file.name}`}
          className="rounded-full p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <CloseIcon className="size-4" />
        </button>
      </div>
    </li>
  );
}
