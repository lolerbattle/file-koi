"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Dropzone from "@/components/Dropzone";
import { formatBytes } from "@/lib/format";
import { CropFailure } from "@/lib/image/crop/client";
import {
  clearCropResult,
  clearCropSession,
  cropLinks,
  cropSession,
  cropWorker,
  isLoaded,
  markLoaded,
  type AspectId,
  type History,
  type Snapshot,
} from "@/lib/image/crop/session";
import { LOST_WORK_MESSAGE, noteHasWork, takeLostWorkNote, useStoreField } from "@/lib/image/sessionStore";
import {
  flipped,
  initialEdit,
  turned,
  withAngle,
  withAspect,
  withExactSize,
  withRect,
  type EditState,
} from "@/lib/image/crop/editState";
import { baseSize, largest, pixelRect } from "@/lib/image/crop/geometry";
import type { CropErrorCode, CropFormat, CropNote } from "@/lib/image/crop/types";
import { IMAGE_MAX_FILE_BYTES } from "@/lib/image/fileLimits";
import { handOff } from "@/lib/image/handoff";
import { downloadBlob, outputName } from "@/lib/image/zip";
import Spinner from "../_components/Spinner";
import CropEditor, { type CropEditorHandle } from "./CropEditor";

// ---------- Options and wording ----------


const ASPECTS: { id: AspectId; label: string; ratio?: number }[] = [
  { id: "free", label: "Free" },
  { id: "original", label: "Original" },
  { id: "1:1", label: "Square", ratio: 1 },
  { id: "4:5", label: "4:5 Instagram", ratio: 4 / 5 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "9:16", label: "9:16 Stories", ratio: 9 / 16 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "custom", label: "Exact size" },
];

const FORMATS: { id: CropFormat; label: string }[] = [
  { id: "original", label: "Keep the same type" },
  { id: "jpeg", label: "JPG: best for photos, opens anywhere" },
  { id: "png", label: "PNG: keeps every detail and see-through areas" },
  { id: "webp", label: "WebP: small, keeps see-through areas" },
];

const ERROR_TEXT: Record<CropErrorCode, string> = {
  "not-image": "This doesn't look like a picture. It may have the wrong file ending.",
  broken: "We couldn't open this picture. It may be damaged or only partly downloaded.",
  "too-big": "This picture is too big to edit in your browser (over 50 megapixels). Try a smaller copy.",
  "heic-failed": "We couldn't open this HEIC photo. Try saving it as a JPG on your phone first.",
  "out-of-memory": "Your device ran out of memory. Try closing other tabs, or use a smaller copy.",
};

const NOTE_TEXT: Record<CropNote, string> = {
  "heic-to-jpeg": "Saved as JPG so it opens on any device.",
  "webp-unsupported": "Your browser can't make WebP files, so we saved a PNG instead (same quality).",
  "transparency-filled": "JPG can't be see-through, so clear areas were filled with white.",
  "info-not-kept": "Camera info can only be kept when a JPG is saved as a JPG.",
};

const MAX_SIDE = 20_000;

// ---------- Undo / redo ----------
// Snapshot and History types live in lib/image/crop/session.ts.

function record(h: History, next: Snapshot, group?: string): History {
  const now = Date.now();
  // Merge quick repeats (dragging the straighten slider, nudging) into one undo step.
  if (group && h.group === group && h.at && now - h.at < 800) return { ...h, present: next, at: now };
  return { past: [...h.past, h.present].slice(-100), present: next, future: [], group, at: now };
}

// ---------- Component ----------

export default function CropTool() {
  const router = useRouter();
  // Work that must survive leaving the page lives in the session store; the
  // worker with the full-size picture lives there too. There's deliberately
  // no clean-up on leaving: Next.js only hides this page.
  const [picture, setPicture] = useStoreField(cropSession, "picture");
  const [error, setError] = useStoreField(cropSession, "error");
  const [history, setHistory] = useStoreField(cropSession, "history");
  const [customText, setCustomText] = useStoreField(cropSession, "customText");
  const [format, setFormat] = useStoreField(cropSession, "format");
  const [strip, setStrip] = useStoreField(cropSession, "strip");
  const [phase, setPhase] = useStoreField(cropSession, "phase");
  const [result, setResult] = useStoreField(cropSession, "result");
  // Just for this visit.
  const [opening, setOpening] = useState(false);
  const [draft, setDraft] = useState<EditState | null>(null);
  const [zoomPct, setZoomPct] = useState(100);

  const editorRef = useRef<CropEditorHandle>(null);

  // After a refresh the picture is gone: say so (once).
  useEffect(() => {
    if (!cropSession.get().picture && takeLostWorkNote("crop")) {
      cropSession.set((s) => ({ ...s, error: LOST_WORK_MESSAGE }));
    }
  }, []);
  const hasWork = !!picture;
  useEffect(() => {
    noteHasWork("crop", hasWork);
  }, [hasWork]);

  const present = history?.present ?? null;
  const edit = draft ?? present?.edit ?? null;
  const W = picture?.width ?? 1;
  const H = picture?.height ?? 1;

  function aspectValue(s: Snapshot, e: EditState = s.edit): number | null {
    if (s.aspect === "free") return null;
    if (s.aspect === "original") {
      const { bw, bh } = baseSize(W, H, e.transform);
      return bw / bh;
    }
    if (s.aspect === "custom") return s.custom ? s.custom.w / s.custom.h : null;
    return ASPECTS.find((a) => a.id === s.aspect)?.ratio ?? null;
  }

  function commit(next: Snapshot, group?: string) {
    setDraft(null);
    setHistory((h) => (h ? record(h, next, group) : h));
  }

  function changeEdit(nextEdit: EditState, group?: string) {
    if (!present) return;
    commit({ ...present, edit: nextEdit }, group);
  }

  // ---------- Opening ----------

  async function openFile(files: File[]) {
    const file = files[0];
    if (!file) return;
    clearCropSession();
    setOpening(true);
    try {
      const opened = await cropWorker().open(file);
      markLoaded(file);
      setPicture({ file, preview: opened.preview, width: opened.width, height: opened.height, hasAlpha: opened.hasAlpha });
      setHistory({ past: [], present: { edit: initialEdit(opened.width, opened.height), aspect: "free", custom: null }, future: [] });
      setCustomText({ w: String(opened.width), h: String(opened.height) });
      setPhase("edit");
    } catch (err) {
      clearCropSession();
      setError(ERROR_TEXT[err instanceof CropFailure ? err.code : "broken"]);
    } finally {
      setOpening(false);
    }
  }

  // ---------- Toolbar actions ----------

  function chooseAspect(id: AspectId) {
    if (!present) return;
    let custom = present.custom;
    if (id === "custom") {
      const w = Math.min(MAX_SIDE, Math.max(1, Math.round(Number(customText.w)) || Math.round(present.edit.rect.w)));
      const h = Math.min(MAX_SIDE, Math.max(1, Math.round(Number(customText.h)) || Math.round(present.edit.rect.h)));
      custom = { w, h };
      setCustomText({ w: String(w), h: String(h) });
    }
    const snap: Snapshot = { ...present, aspect: id, custom };
    const edit =
      id === "custom" && custom
        ? withExactSize(present.edit, custom.w, custom.h, W, H)
        : withAspect(present.edit, aspectValue(snap), W, H);
    commit({ ...snap, edit });
  }

  function setCustomSize(which: "w" | "h", text: string) {
    const nextText = { ...customText, [which]: text };
    setCustomText(nextText);
    const w = Math.round(Number(nextText.w));
    const h = Math.round(Number(nextText.h));
    if (!present || !(w >= 1 && h >= 1 && w <= MAX_SIDE && h <= MAX_SIDE)) return;
    const snap: Snapshot = { ...present, aspect: "custom", custom: { w, h } };
    commit({ ...snap, edit: withExactSize(present.edit, w, h, W, H) }, "custom-size");
  }

  function turnBy(dir: 1 | -1) {
    if (!present) return;
    const nextEdit = turned(present.edit, W, H, dir);
    // "Original" shape follows the picture when it's turned sideways.
    const snap: Snapshot = { ...present, edit: nextEdit };
    commit(present.aspect === "original" ? { ...snap, edit: withAspect(nextEdit, aspectValue(snap, nextEdit), W, H) } : snap);
  }

  function flipOn(axis: "h" | "v") {
    if (present) changeEdit(flipped(present.edit, W, H, axis));
  }

  function straighten(angle: number) {
    if (present) changeEdit(withAngle(present.edit, angle, W, H), "angle");
  }

  function undo() {
    setDraft(null);
    setHistory((h) =>
      h && h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h,
    );
  }

  function redo() {
    setDraft(null);
    setHistory((h) =>
      h && h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h,
    );
  }

  function reset() {
    if (!picture) return;
    commit({ edit: initialEdit(W, H), aspect: "free", custom: null });
    setCustomText({ w: String(W), h: String(H) });
    editorRef.current?.fit();
  }

  /** Esc in the editor: put the box back around the whole picture (keeps turns and tilt). */
  function cancelCrop() {
    if (!present) return;
    const { bw, bh } = baseSize(W, H, present.edit.transform);
    const box = largest(bw, bh, present.edit.transform.angle, aspectValue(present));
    commit({ ...present, edit: withRect(present.edit, box) });
  }

  // Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y while editing.
  const keyRef = useRef({ undo, redo });
  useEffect(() => {
    keyRef.current = { undo, redo };
  });
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA") return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) keyRef.current.undo();
      else if ((k === "z" && e.shiftKey) || k === "y") keyRef.current.redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---------- Saving ----------

  const crop = edit ? pixelRect(edit.rect) : null;
  const out =
    crop && present?.aspect === "custom" && present.custom ? present.custom : crop ? { w: crop.w, h: crop.h } : null;

  async function apply() {
    if (!edit || !crop || !out || !picture) return;
    setPhase("rendering");
    setError(null);
    try {
      // The worker should still hold the full-size picture; if it doesn't
      // (it was ever restarted), load it again first rather than hang.
      if (!isLoaded(picture.file)) {
        const reopened = await cropWorker().open(picture.file);
        reopened.preview.close();
        markLoaded(picture.file);
      }
      const r = await cropWorker().render({
        transform: edit.transform,
        rect: crop,
        outWidth: out.w,
        outHeight: out.h,
        format,
        stripMetadata: strip,
      });
      clearCropResult();
      setResult({ blob: r.blob, url: cropLinks.make(r.blob), ext: r.ext, width: r.width, height: r.height, notes: r.notes });
      setPhase("preview");
    } catch (err) {
      setError(ERROR_TEXT[err instanceof CropFailure ? err.code : "broken"]);
      setPhase("edit");
    }
  }

  const fileName = picture && result ? outputName(picture.file.name, result.ext, "cropped") : "";

  function compressThis() {
    if (!result) return;
    handOff(new File([result.blob], fileName, { type: result.blob.type }));
    router.push("/image-tools/compress");
  }

  // ---------- Render ----------

  if (!picture || !present || !edit) {
    return (
      <div className="space-y-4">
        <Dropzone onFiles={openFile} accepted={["jpg", "png", "webp", "heic"]} maxBytes={IMAGE_MAX_FILE_BYTES} multiple={false} />
        {opening && (
          <p className="flex items-center gap-2 text-sm text-zinc-500">
            <Spinner className="size-4" /> Opening your picture…
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (phase === "preview" && result) {
    return (
      <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
        <div className="flex flex-wrap items-center gap-3 border-b border-zinc-100 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-zinc-900">{fileName}</p>
            <p className="text-xs tabular-nums text-zinc-500">
              {result.width} × {result.height} px · {formatBytes(result.blob.size)} · {result.ext.toUpperCase()}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPhase("edit")}
            className="rounded-lg px-3 py-2 text-sm text-zinc-500 transition hover:text-zinc-900"
          >
            ← Back to editing
          </button>
        </div>
        <div
          className="flex h-[60vh] items-center justify-center p-4"
          style={{
            backgroundColor: "#fff",
            backgroundImage: "conic-gradient(#f4f4f5 25%, transparent 0 50%, #f4f4f5 0 75%, transparent 0)",
            backgroundSize: "16px 16px",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob: URL */}
          <img src={result.url} alt="Your cropped picture" className="max-h-full max-w-full object-contain shadow-sm" />
        </div>
        {result.notes.length > 0 && (
          <ul className="space-y-0.5 border-t border-zinc-100 px-4 py-2 text-xs text-zinc-500">
            {result.notes.map((n) => (
              <li key={n}>{NOTE_TEXT[n]}</li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-100 px-4 py-3">
          <button
            type="button"
            onClick={compressThis}
            className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-900 transition hover:border-zinc-300"
          >
            Compress this →
          </button>
          <button
            type="button"
            onClick={() => downloadBlob(result.blob, fileName)}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-strong"
          >
            Download
          </button>
        </div>
      </section>
    );
  }

  const aspect = aspectValue(present, edit);
  const t = edit.transform;
  const resizedNote =
    present.aspect === "custom" && present.custom && crop && (crop.w !== present.custom.w || crop.h !== present.custom.h);

  return (
    <div className="space-y-4">
      {/* ---------- File + top tools ---------- */}
      <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-3 py-2">
          <p className="mr-auto min-w-0 truncate px-1 text-sm font-medium text-zinc-900">{picture.file.name}</p>
          <ToolButton label="Undo (Ctrl+Z)" onClick={undo} disabled={!history?.past.length}>
            <path d="M9 14 4 9l5-5" />
            <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
          </ToolButton>
          <ToolButton label="Redo (Ctrl+Shift+Z)" onClick={redo} disabled={!history?.future.length}>
            <path d="m15 14 5-5-5-5" />
            <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
          </ToolButton>
          <button
            type="button"
            onClick={reset}
            className="rounded-lg px-2.5 py-1.5 text-sm text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={clearCropSession}
            title="Forget this picture and your edits"
            className="rounded-lg px-2.5 py-1.5 text-sm text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
          >
            Start over
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-3 py-2">
          <ToolButton label="Rotate left" onClick={() => turnBy(-1)}>
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
          </ToolButton>
          <ToolButton label="Rotate right" onClick={() => turnBy(1)}>
            <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
            <path d="M21 3v5h-5" />
          </ToolButton>
          <ToolButton label="Flip left to right" onClick={() => flipOn("h")} pressed={t.flipH}>
            <path d="M12 3v18" />
            <path d="M8 7 3 12l5 5V7Z" />
            <path d="M16 7l5 5-5 5V7Z" />
          </ToolButton>
          <ToolButton label="Flip top to bottom" onClick={() => flipOn("v")} pressed={t.flipV}>
            <path d="M3 12h18" />
            <path d="M7 8l5-5 5 5H7Z" />
            <path d="M7 16l5 5 5-5H7Z" />
          </ToolButton>
          <span className="mx-1 h-6 w-px bg-zinc-200" aria-hidden="true" />
          <ToolButton label="Zoom out (−)" onClick={() => editorRef.current?.zoomOut()}>
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4M8 11h6" />
          </ToolButton>
          <ToolButton label="Zoom in (+)" onClick={() => editorRef.current?.zoomIn()}>
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4M8 11h6M11 8v6" />
          </ToolButton>
          <button
            type="button"
            onClick={() => editorRef.current?.fit()}
            className="rounded-lg px-2.5 py-1.5 text-sm text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900"
          >
            Fit
          </button>
          <span className="text-xs tabular-nums text-zinc-400">{zoomPct}%</span>
        </div>

        {/* ---------- Canvas ---------- */}
        <div className="h-[55vh] min-h-[300px] bg-zinc-100 sm:h-[60vh]">
          <CropEditor
            ref={editorRef}
            preview={picture.preview}
            width={W}
            height={H}
            state={edit}
            aspect={aspect}
            onChange={(next, how) => {
              if (how.commit) changeEdit(next, how.group);
              else setDraft(next);
            }}
            onApply={apply}
            onCancelCrop={cancelCrop}
            onZoomChange={setZoomPct}
          />
        </div>

        {/* ---------- Straighten ---------- */}
        <div className="flex flex-wrap items-center gap-3 border-t border-zinc-100 px-4 py-3">
          <label htmlFor="straighten" className="text-sm font-medium text-zinc-900">
            Straighten
          </label>
          <input
            id="straighten"
            type="range"
            min={-45}
            max={45}
            step={0.1}
            value={t.angle}
            onChange={(e) => straighten(Number(e.target.value))}
            onDoubleClick={() => straighten(0)}
            aria-valuetext={`${t.angle.toFixed(1)} degrees`}
            className="min-w-[160px] flex-1 accent-accent"
          />
          <span className="w-14 text-right text-sm font-semibold tabular-nums text-zinc-900">
            {t.angle > 0 ? "+" : ""}
            {t.angle.toFixed(1)}°
          </span>
          {t.angle !== 0 && (
            <button type="button" onClick={() => straighten(0)} className="text-xs text-zinc-500 hover:text-zinc-900">
              Level
            </button>
          )}
        </div>
      </section>

      {/* ---------- Shape ---------- */}
      <section className="rounded-2xl border border-zinc-200 bg-white p-4 sm:p-5">
        <h2 className="text-sm font-semibold text-zinc-900">Shape</h2>
        <div role="radiogroup" aria-label="Crop shape" className="mt-3 flex flex-wrap gap-2">
          {ASPECTS.map((a) => {
            const active = present.aspect === a.id;
            return (
              <button
                key={a.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => chooseAspect(a.id)}
                className={`rounded-full border px-3 py-1.5 text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  active
                    ? "border-accent bg-accent-soft font-medium text-accent-strong"
                    : "border-zinc-200 text-zinc-700 hover:border-zinc-300"
                }`}
              >
                {a.label}
              </button>
            );
          })}
        </div>
        {present.aspect === "custom" && (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <NumberField label="Width (px)" value={customText.w} onChange={(v) => setCustomSize("w", v)} />
            <span className="pb-2 text-zinc-400">×</span>
            <NumberField label="Height (px)" value={customText.h} onChange={(v) => setCustomSize("h", v)} />
          </div>
        )}
        <p className="mt-3 text-sm tabular-nums text-zinc-500" aria-live="polite">
          {crop && (
            <>
              Crop: <span className="font-medium text-zinc-900">{crop.w} × {crop.h} px</span>
              {resizedNote && out && (
                <>
                  {" "}· saved at <span className="font-medium text-zinc-900">{out.w} × {out.h} px</span>
                </>
              )}
            </>
          )}
        </p>
      </section>

      {/* ---------- Save ---------- */}
      <section className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-4 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="crop-format" className="text-sm font-medium text-zinc-900">
              Save as
            </label>
            <select
              id="crop-format"
              value={format}
              onChange={(e) => setFormat(e.target.value as CropFormat)}
              className="mt-2 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm focus:border-accent focus:outline-none"
            >
              {FORMATS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
            {picture.hasAlpha && format === "jpeg" && (
              <p className="mt-1 text-xs text-amber-800">JPG can&apos;t be see-through: clear areas will become white.</p>
            )}
          </div>
          <label className="flex items-start gap-3 self-end text-sm">
            <input
              type="checkbox"
              checked={strip}
              onChange={(e) => setStrip(e.target.checked)}
              className="mt-0.5 size-4 accent-accent"
            />
            <span>
              <span className="font-medium text-zinc-900">Remove location and camera info</span>
              <span className="block text-zinc-500">Recommended. Photos can secretly include where they were taken.</span>
            </span>
          </label>
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-zinc-400">Enter crops · Esc resets the box · arrow keys nudge it (Shift for 10 px)</p>
          <button
            type="button"
            onClick={apply}
            disabled={phase === "rendering"}
            className="flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-strong disabled:opacity-60"
          >
            {phase === "rendering" && <Spinner className="size-4" />}
            {phase === "rendering" ? "Cropping…" : "Crop & preview"}
          </button>
        </div>
      </section>
    </div>
  );
}

function ToolButton({
  label,
  onClick,
  disabled,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={`flex size-9 items-center justify-center rounded-lg transition focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-30 ${
        pressed ? "bg-accent-soft text-accent-strong" : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
      }`}
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="text-sm">
      <span className="font-medium text-zinc-900">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_SIDE}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 block w-28 rounded-lg border border-zinc-200 px-3 py-2 text-sm tabular-nums focus:border-accent focus:outline-none"
      />
    </label>
  );
}
