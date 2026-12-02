"use client";

import { useEffect, useEffectEvent, useState } from "react";
import Dropzone from "@/components/Dropzone";
import { CloseIcon, FileIcon } from "@/components/icons";
import { formatBytes } from "@/lib/format";
import { CompressPool } from "@/lib/image/compressPool";
import { IMAGE_MAX_FILE_BYTES } from "@/lib/image/fileLimits";
import {
  compressRuntime as rt,
  compressSession,
  type CompressItem as Item,
  type CompressResult as Result,
} from "@/lib/image/compressSession";
import type {
  CompressErrorCode,
  CompressNote,
  CompressSettings,
  OutputFormat,
} from "@/lib/image/compressTypes";
import { estimateSize, updateModel } from "@/lib/image/estimate";
import { takeHandOff } from "@/lib/image/handoff";
import {
  LOST_WORK_MESSAGE,
  noteHasWork,
  takeLostWorkNote,
  useStoreField,
} from "@/lib/image/sessionStore";
import { downloadBlob, makeZip, outputName } from "@/lib/image/zip";
import Spinner from "../_components/Spinner";
import CompareViewer, { type ViewerItem } from "./CompareViewer";
import AnimatedBytes from "./AnimatedBytes";

// ---------- Settings ----------

// The slider runs from QUALITY_MIN to 100%. Below ~40% photos start to
// look noticeably blocky, so we don't go lower.
const QUALITY_MIN = 40;
const QUALITY_MAX = 100;
// Starts in the middle (70%): see DEFAULT_COMPRESS_SETTINGS in lib/image/compressSession.ts.

const FORMATS: { id: OutputFormat; label: string }[] = [
  { id: "original", label: "Keep the same type" },
  { id: "jpeg", label: "JPG: best for photos, opens anywhere" },
  { id: "webp", label: "WebP: smallest, works in modern apps" },
  { id: "png", label: "PNG: keeps every detail, bigger files" },
];

const MAX_FILE_BYTES = IMAGE_MAX_FILE_BYTES;
const MAX_SIDE = 20_000;

// ---------- Friendly wording ----------

const ERROR_TEXT: Record<CompressErrorCode, string> = {
  "not-image":
    "This doesn't look like a picture. It may have the wrong file ending.",
  broken: "We couldn't open this picture. It may be damaged or only partly downloaded.",
  "too-big":
    "This picture is too big to handle in your browser (over 50 megapixels). Try a smaller copy.",
  "heic-failed":
    "We couldn't open this HEIC photo. Try saving it as a JPG on your phone first.",
  "out-of-memory":
    "Your device ran out of memory on this one. Try closing other tabs, or use a smaller copy.",
};

function noteText(note: CompressNote, ext: string): string {
  switch (note) {
    case "kept-original":
      return "This was already as small as it gets, so we kept your original.";
    case "kept-original-cleaned":
      return "This was already as small as it gets, so we kept your original and just removed the location and camera info.";
    case "kept-original-has-info":
      return "This was already as small as it gets, so we kept your original. It still has its location and camera info. Choose JPG under More options to remove it.";
    case "bigger-after-convert":
      return `Heads up: the ${ext.toUpperCase()} version is bigger than your original.`;
    case "png-lossless":
      return "PNG keeps every detail, so the quality setting doesn't change it. For a much smaller file, choose WebP or JPG under More options.";
    case "webp-unsupported":
      return "Your browser can't make WebP files, so we made a JPG instead.";
    case "heic-to-jpeg":
      return "Saved as JPG so it opens on any device.";
    case "info-not-kept":
      return "Camera info can only be kept when a JPG is saved as a JPG.";
    case "transparency-filled":
      return "JPG can't be see-through, so clear areas were filled with white.";
  }
}

// ---------- Items ----------
// Item and Result live in lib/image/compressSession.ts.

/** The size to show for a picture right now: exact, estimated ("~"), or unknown (null). */
type Display = { size: number; kept: boolean; approx: boolean };

function isKept(result: Result): boolean {
  return result.notes.some((n) => n.startsWith("kept-original"));
}

function displayFor(item: Item, settings: CompressSettings): Display | null {
  if (item.status === "done" && item.result) {
    return { size: item.result.blob.size, kept: isKept(item.result), approx: false };
  }
  if (item.status === "working") {
    const estimate = estimateSize(item.model, settings, item.file.size);
    if (estimate) return { ...estimate, approx: true };
  }
  return null;
}

let idCounter = 0;
const newId = () => `img-${++idCounter}`;

function isHeicName(name: string): boolean {
  return /\.(heic|heif)$/i.test(name);
}

function parseSide(value: string): number | null {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_SIDE) : null;
}

export default function CompressTool() {
  // The pictures and settings live in the session store, and the workers
  // and picture links in `rt` (compressRuntime), so they survive leaving
  // the page. There's deliberately no clean-up on leaving: Next.js only
  // hides this page. Memory is freed when pictures are removed or cleared.
  const [items, setItems] = useStoreField(compressSession, "items");
  const [settings, setSettings] = useStoreField(compressSession, "settings");
  const [widthText, setWidthText] = useStoreField(compressSession, "widthText");
  const [heightText, setHeightText] = useStoreField(compressSession, "heightText");
  const [notice, setNotice] = useStoreField(compressSession, "notice");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zipping, setZipping] = useState(false);

  // After a refresh the pictures are gone: say so (once).
  useEffect(() => {
    if (compressSession.get().items.length === 0 && takeLostWorkNote("compress")) {
      compressSession.set((s) => ({ ...s, notice: LOST_WORK_MESSAGE }));
    }
  }, []);
  const hasWork = items.length > 0;
  useEffect(() => {
    noteHasWork("compress", hasWork);
  }, [hasWork]);

  // Picture sent over from another tool ("Compress this" after cropping).
  // Picked up just after the page settles, so it's only added once.
  const pickUpHandOff = useEffectEvent(() => {
    const file = takeHandOff();
    if (file) addFiles([file]);
  });
  useEffect(() => {
    const id = setTimeout(pickUpHandOff, 0);
    return () => clearTimeout(id);
  }, []);

  function setUrls(id: string, key: "original" | "result", next: string[]) {
    const all = rt.urls.get(`${id}:${key}`);
    all?.forEach((u) => URL.revokeObjectURL(u));
    rt.urls.set(`${id}:${key}`, next);
  }

  function process(ids: string[], s: CompressSettings) {
    rt.pool ??= new CompressPool();
    const pool = rt.pool;

    for (const id of ids) {
      const file = rt.files.get(id);
      if (!file) continue;
      const token = ++rt.tokenCounter;
      rt.tokens.set(id, token);

      pool.run(file, s).then((res) => {
        // Ignore answers for removed pictures or old settings.
        if (!res || rt.tokens.get(id) !== token) return;

        if (!res.ok) {
          setItems((prev) =>
            prev.map((it) =>
              it.id === id ? { ...it, status: "error", error: res.error, result: undefined } : it,
            ),
          );
          return;
        }

        const url = URL.createObjectURL(res.blob);
        const previewUrl = res.previewBlob ? URL.createObjectURL(res.previewBlob) : undefined;
        setUrls(id, "result", previewUrl ? [url, previewUrl] : [url]);
        const result: Result = { ...res, url, previewUrl };
        setItems((prev) =>
          prev.map((it) =>
            it.id === id
              ? {
                  ...it,
                  status: "done",
                  result,
                  error: undefined,
                  model: updateModel(it.model, s, res, isKept(result)),
                }
              : it,
          ),
        );
      });
    }
  }

  function addFiles(files: File[]) {
    if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") {
      setNotice(
        "Your browser is too old for this tool. Please update it, or try the latest Chrome, Edge, Firefox or Safari.",
      );
      return;
    }
    setNotice(null);

    const added: Item[] = files.map((file) => {
      const id = newId();
      rt.files.set(id, file);
      // Most browsers can't show HEIC, so wait for the converted preview.
      const originalUrl = isHeicName(file.name) ? null : URL.createObjectURL(file);
      if (originalUrl) setUrls(id, "original", [originalUrl]);
      return { id, file, status: "working", originalUrl };
    });

    setItems((prev) => [...prev, ...added]);
    process(
      added.map((it) => it.id),
      settings,
    );
  }

  /** Apply new settings now, and redo every picture shortly after. */
  function updateSettings(patch: Partial<CompressSettings>) {
    const next = { ...settings, ...patch };
    setSettings(next);
    if (items.length === 0) return;

    setItems((prev) =>
      prev.map((it) => (it.status === "done" ? { ...it, status: "working" } : it)),
    );
    // Stop work for the old settings: forget its answers and stop the
    // workers, so the newest slider position starts as soon as possible.
    rt.tokens.clear();
    rt.pool?.cancelAll();
    if (rt.timer) clearTimeout(rt.timer);
    rt.timer = setTimeout(() => {
      process([...rt.files.keys()], next);
    }, 350);
  }

  function removeItem(id: string) {
    rt.files.delete(id);
    rt.tokens.delete(id);
    setUrls(id, "original", []);
    setUrls(id, "result", []);
    if (selectedId === id) setSelectedId(null);
    setItems((prev) => prev.filter((it) => it.id !== id));
  }

  function clearAll() {
    for (const id of [...rt.files.keys()]) removeItem(id);
    rt.pool?.cancelQueued();
    setSelectedId(null);
  }

  async function downloadAll() {
    const done = items.filter((it) => it.status === "done" && it.result);
    if (done.length === 0) return;
    setZipping(true);
    try {
      const zip = await makeZip(
        done.map((it) => ({
          name: outputName(it.file.name, it.result!.ext),
          blob: it.result!.blob,
        })),
      );
      downloadBlob(zip, "compressed-pictures.zip");
    } catch {
      setNotice("Sorry, we couldn't make the zip file. Try downloading the pictures one by one.");
    } finally {
      setZipping(false);
    }
  }

  const working = items.filter((it) => it.status === "working").length;
  // Pictures that have been shrunk at least once (their row has a Download button).
  const withResult = items.filter((it) => it.status !== "error" && it.result).length;

  // Summary totals: exact sizes where ready, estimates where still working.
  const displays = items.map((it) => ({ it, d: displayFor(it, settings) }));
  const counted = displays.filter((x) => x.d !== null);
  const before = counted.reduce((n, x) => n + x.it.file.size, 0);
  const after = counted.reduce((n, x) => n + x.d!.size, 0);
  const saved = before - after;
  const approx = counted.some((x) => x.d!.approx);
  // Recalculating a picture we can't estimate (e.g. after changing the format).
  const unknown = displays.some((x) => x.d === null && x.it.status === "working" && x.it.result);
  const pngOnly = settings.format === "png";

  // Pictures that can be opened in the before/after viewer.
  const viewerItems: ViewerItem[] = items.flatMap((it) => {
    const beforeSrc = it.originalUrl ?? it.result?.previewUrl;
    if (it.status === "error" || !it.result || !beforeSrc) return [];
    return [
      {
        id: it.id,
        name: it.file.name,
        originalSize: it.file.size,
        beforeSrc,
        afterSrc: it.result.url,
        width: it.result.originalWidth,
        height: it.result.originalHeight,
        compressed: displayFor(it, settings),
        working: it.status === "working",
        download:
          it.status === "done"
            ? { url: it.result.url, name: outputName(it.file.name, it.result.ext) }
            : null,
      },
    ];
  });
  const viewerIndex = viewerItems.findIndex((v) => v.id === selectedId);

  /** Close the viewer and put keyboard focus back on that picture's row, without scrolling. */
  function closeViewer() {
    const id = selectedId;
    setSelectedId(null);
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-row-id="${id}"]`)
        ?.focus({ preventScroll: true });
    });
  }

  return (
    <div className="space-y-6">
      <Dropzone
        onFiles={addFiles}
        accepted={["jpg", "png", "webp", "heic"]}
        maxBytes={MAX_FILE_BYTES}
      />

      {notice && (
        <p
          role="alert"
          className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {notice}
        </p>
      )}

      {/* ---------- Settings ---------- */}
      <section className="rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6">
        <h2 className="text-base font-semibold tracking-tight text-zinc-900">
          How small should they be?
        </h2>
        <div className={`mt-4 ${pngOnly ? "opacity-50" : ""}`}>
          <div className="flex items-baseline justify-between">
            <label htmlFor="quality" className="text-sm font-medium text-zinc-900">
              Quality
            </label>
            <span className="text-sm font-semibold tabular-nums text-zinc-900">
              {pngOnly ? "—" : `${Math.round(settings.quality * 100)}%`}
            </span>
          </div>
          <input
            id="quality"
            type="range"
            min={QUALITY_MIN}
            max={QUALITY_MAX}
            step={1}
            value={Math.round(settings.quality * 100)}
            disabled={pngOnly}
            aria-describedby="quality-hint"
            aria-valuetext={`${Math.round(settings.quality * 100)}% quality`}
            onChange={(e) => updateSettings({ quality: Number(e.target.value) / 100 })}
            className="mt-2 w-full accent-accent disabled:cursor-not-allowed"
          />
          <div className="mt-1 flex justify-between text-xs text-zinc-500" aria-hidden="true">
            <span>Smaller file</span>
            <span>Better quality</span>
          </div>
        </div>
        <p id="quality-hint" className="mt-2 text-xs text-zinc-500">
          {pngOnly
            ? "You've chosen PNG, which keeps every detail, so quality can't be changed. Pick JPG or WebP under More options for a smaller file."
            : "Most people can't see a difference above 70%."}
        </p>

        <label className="mt-5 flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            checked={settings.stripMetadata}
            onChange={(e) => updateSettings({ stripMetadata: e.target.checked })}
            className="mt-0.5 size-4 accent-accent"
          />
          <span>
            <span className="font-medium text-zinc-900">Remove location and camera info</span>
            <span className="block text-zinc-500">
              Recommended. Photos can secretly include where they were taken.
            </span>
          </span>
        </label>

        <details className="group mt-5 border-t border-zinc-100 pt-4">
          <summary className="cursor-pointer text-sm font-medium text-zinc-700 hover:text-zinc-900">
            More options
          </summary>

          <div className="mt-4 grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="max-width" className="text-sm font-medium text-zinc-900">
                Max width (pixels)
              </label>
              <input
                id="max-width"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_SIDE}
                placeholder="No limit"
                value={widthText}
                onChange={(e) => {
                  setWidthText(e.target.value);
                  updateSettings({ maxWidth: parseSide(e.target.value) });
                }}
                className="mt-2 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="max-height" className="text-sm font-medium text-zinc-900">
                Max height (pixels)
              </label>
              <input
                id="max-height"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_SIDE}
                placeholder="No limit"
                value={heightText}
                onChange={(e) => {
                  setHeightText(e.target.value);
                  updateSettings({ maxHeight: parseSide(e.target.value) });
                }}
                className="mt-2 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:border-accent focus:outline-none"
              />
            </div>
            <p className="-mt-3 text-xs text-zinc-500 sm:col-span-2">
              Pictures keep their shape and are never made bigger.
            </p>

            <div className="sm:col-span-2">
              <label htmlFor="format" className="text-sm font-medium text-zinc-900">
                Save as
              </label>
              <select
                id="format"
                value={settings.format}
                onChange={(e) => updateSettings({ format: e.target.value as OutputFormat })}
                className="mt-2 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none"
              >
                {FORMATS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </details>
      </section>

      {/* ---------- Results ---------- */}
      {items.length > 0 && (
        <section className="rounded-2xl border border-zinc-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 px-5 py-4">
            <div aria-live="polite">
              <p className="text-sm font-semibold text-zinc-900">
                {items.length} {items.length === 1 ? "picture" : "pictures"}
                {working > 0 && <span className="font-normal text-zinc-500"> · shrinking {working}…</span>}
              </p>
              {unknown ? (
                <p className="text-sm text-zinc-500">
                  {formatBytes(items.reduce((n, it) => n + it.file.size, 0))} → working out new sizes…
                </p>
              ) : (
                counted.length > 0 && (
                  <p className="text-sm text-zinc-500">
                    {formatBytes(before)} → {approx && "~"}
                    <AnimatedBytes value={after} animate={!approx} />
                    {saved > 0 && (
                      <span className="font-medium text-emerald-700">
                        {" "}· {approx && "~"}
                        <AnimatedBytes value={saved} animate={!approx} /> smaller
                      </span>
                    )}
                  </p>
                )
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={clearAll}
                className="rounded-lg px-3 py-2 text-sm text-zinc-500 transition hover:text-zinc-900"
              >
                Clear all
              </button>
              {withResult > 1 && (
                <button
                  type="button"
                  onClick={downloadAll}
                  disabled={zipping || working > 0}
                  className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-strong disabled:opacity-50"
                >
                  {zipping ? "Making zip…" : `Download all (${withResult}) as .zip`}
                </button>
              )}
            </div>
          </div>

          <p className="px-5 pt-3 text-xs text-zinc-400">
            Click a picture to compare before and after.
          </p>

          <ul className="divide-y divide-zinc-100">
            {items.map((item) => (
              <ResultRow
                key={item.id}
                item={item}
                display={displayFor(item, settings)}
                onSelect={() => setSelectedId(item.id)}
                onRemove={() => removeItem(item.id)}
              />
            ))}
          </ul>
        </section>
      )}

      {viewerIndex >= 0 && (
        <CompareViewer
          items={viewerItems}
          index={viewerIndex}
          onIndex={(i) => setSelectedId(viewerItems[i].id)}
          onClose={closeViewer}
          quality={settings.quality}
          qualityMin={QUALITY_MIN}
          qualityMax={QUALITY_MAX}
          qualityDisabled={pngOnly}
          onQuality={(q) => updateSettings({ quality: q })}
        />
      )}
    </div>
  );
}

function ResultRow({
  item,
  display,
  onSelect,
  onRemove,
}: {
  item: Item;
  display: Display | null;
  onSelect: () => void;
  onRemove: () => void;
}) {
  const { file, result, status, error } = item;
  const thumb = item.originalUrl ?? result?.previewUrl ?? result?.url ?? null;
  const beforeSrc = item.originalUrl ?? result?.previewUrl;
  const approx = display?.approx ?? false;
  // Bytes saved (negative if the new file is bigger).
  const diff = display ? file.size - display.size : 0;
  const resized =
    result && (result.width !== result.originalWidth || result.height !== result.originalHeight);
  const canCompare = status !== "error" && !!result && !!beforeSrc;

  return (
    <li>
      <div className="flex items-center gap-3 px-5 py-3">
        <button
          type="button"
          onClick={onSelect}
          disabled={!canCompare}
          data-row-id={item.id}
          aria-haspopup={canCompare ? "dialog" : undefined}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default"
        >
          <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-100">
            {thumb ? (
              // eslint-disable-next-line @next/next/no-img-element -- local blob: URL
              <img src={thumb} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
            ) : (
              <FileIcon className="size-5 text-zinc-400" />
            )}
          </span>

          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-zinc-900">{file.name}</span>
            <span className="block text-sm text-zinc-500">
              {status === "error" ? (
                <span className="text-amber-800">{error ? ERROR_TEXT[error] : ERROR_TEXT.broken}</span>
              ) : display ? (
                <span>
                  <span className="tabular-nums">
                    {formatBytes(file.size)} → {approx && "~"}
                    <AnimatedBytes value={display.size} animate={!approx} />
                  </span>
                  {resized && (
                    <span className="text-zinc-400">
                      {" "}· {result.originalWidth}×{result.originalHeight} → {result.width}×{result.height}
                    </span>
                  )}
                </span>
              ) : result ? (
                <span className="tabular-nums">{formatBytes(file.size)} → working out new size…</span>
              ) : (
                <span className="tabular-nums">{formatBytes(file.size)} · shrinking…</span>
              )}
            </span>
          </span>
        </button>

        {status !== "error" && (display || result) && (
          <span
            className={`hidden shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold sm:inline ${
              !display || display.kept || diff <= 0
                ? "bg-zinc-100 text-zinc-600"
                : "bg-emerald-50 text-emerald-700"
            }`}
          >
            {!display ? (
              "Working…"
            ) : display.kept ? (
              "Kept original"
            ) : diff === 0 ? (
              "Same size"
            ) : (
              <>
                {approx && "~"}
                <AnimatedBytes value={Math.abs(diff)} animate={!approx} />
                {diff > 0 ? " smaller" : " bigger"}
              </>
            )}
          </span>
        )}

        {/* Always in the same place: disabled with a spinner while working, so nothing shifts. */}
        {status !== "error" &&
          (status === "done" && result ? (
            <a
              href={result.url}
              download={outputName(file.name, result.ext)}
              className="shrink-0 rounded-lg border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-900 transition hover:border-zinc-300"
            >
              Download
            </a>
          ) : (
            <button
              type="button"
              disabled
              aria-label="Download (getting it ready)"
              className="relative shrink-0 cursor-wait rounded-lg border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-400"
            >
              <span className="invisible">Download</span>
              <span className="absolute inset-0 flex items-center justify-center">
                <Spinner className="size-4" />
              </span>
            </button>
          ))}

        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${file.name}`}
          className="shrink-0 rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
        >
          <CloseIcon className="size-4" />
        </button>
      </div>

      {result && status !== "error" && result.notes.length > 0 && (
        <ul className="-mt-1 space-y-0.5 px-5 pb-3 pl-20 text-xs text-zinc-500">
          {result.notes.map((n) => (
            <li key={n}>{noteText(n, result.ext)}</li>
          ))}
        </ul>
      )}
    </li>
  );
}
