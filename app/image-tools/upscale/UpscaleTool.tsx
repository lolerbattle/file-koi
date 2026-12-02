"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Dropzone from "@/components/Dropzone";
import {
  LOST_WORK_MESSAGE,
  noteHasWork,
  takeLostWorkNote,
  useStoreField,
} from "@/lib/image/sessionStore";
import { UpscaleJob, prepareOffline, reencode } from "@/lib/image/upscale/client";
import {
  clearUpscaleResult,
  clearUpscaleSession,
  setUpscaleJob,
  upscaleLinks,
  upscaleSession,
} from "@/lib/image/upscale/session";
import { checkSize, outputSize } from "@/lib/image/upscale/limits";
import { DOWNLOAD_LABEL, isSaved } from "@/lib/image/upscale/modelFiles";
import type {
  AiMethod,
  OutputType,
  UpscaleErrorCode,
  UpscaleMethod,
  UpscaleStage,
} from "@/lib/image/upscale/types";
import { IMAGE_MAX_FILE_BYTES } from "@/lib/image/fileLimits";
import { downloadBlob, outputName } from "@/lib/image/zip";
import Spinner from "../_components/Spinner";
import ZoomCompare, { ZoomButtons, type ZoomCompareHandle } from "../_components/ZoomCompare";

// ---------- Wording ----------

const METHODS: { id: UpscaleMethod; name: string; description: string }[] = [
  {
    id: "standard",
    name: "Standard",
    description: "Instant and works everywhere, even offline. Smooth, but doesn't add new detail.",
  },
  {
    id: "ai-quick",
    name: "AI – Quick",
    description: "A small AI model sharpens edges. Good for clean pictures and graphics.",
  },
  {
    id: "ai-best",
    name: "AI – Best",
    description: "Sharpest for real photos. Also cleans up blur, noise and blocky compression.",
  },
];

const METHOD_NAME: Record<UpscaleMethod, string> = {
  standard: "Standard",
  "ai-quick": "AI – Quick",
  "ai-best": "AI – Best",
};

const STAGE_TEXT: Record<UpscaleStage, string> = {
  downloading: "Downloading the AI model (one time only)…",
  starting: "Getting ready…",
  enlarging: "Enlarging your picture…",
  finishing: "Finishing up…",
};

const ERROR_TEXT: Record<UpscaleErrorCode, string> = {
  "not-image": "This doesn't look like a JPG, PNG or WebP picture.",
  broken: "We couldn't open this picture. It may be damaged or only partly downloaded.",
  "too-big": "This picture is too big to enlarge in your browser. Try 2x, or a smaller picture.",
  "model-unavailable":
    "This needs the internet to get started. Check your connection and try again. Once it has worked online, it keeps working offline.",
  "out-of-memory":
    "Your device ran out of memory. Try 2x instead of 4x, a smaller picture, or close other tabs.",
  failed: "Something went wrong while enlarging. Please try again, or try a different option.",
};

const BACKEND_TEXT: Record<string, string> = {
  webgpu: "using your graphics chip",
  webgl: "using your graphics chip",
  wasm: "using your processor",
  cpu: "using your processor",
  canvas: "",
};

// ---------- Small helpers ----------

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
}

function timeLeft(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 10) return "A few seconds left";
  if (s < 60) return `About ${Math.round(s / 5) * 5} seconds left`;
  const m = Math.round(s / 60);
  return `About ${m} minute${m === 1 ? "" : "s"} left`;
}

function duration(ms: number): string {
  const s = ms / 1000;
  return s < 60 ? `${s < 10 ? s.toFixed(1) : Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

type Capabilities = { webgpu: boolean; webgl: boolean };

async function detectCapabilities(): Promise<Capabilities> {
  let webgpu = false;
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    webgpu = !!(gpu && (await gpu.requestAdapter()));
  } catch {
    webgpu = false;
  }
  let webgl = false;
  try {
    webgl = typeof OffscreenCanvas !== "undefined" && !!new OffscreenCanvas(1, 1).getContext("webgl2");
  } catch {
    webgl = false;
  }
  return { webgpu, webgl };
}


export default function UpscaleTool() {
  // Work that must survive leaving the page lives in the session store.
  const [picture, setPicture] = useStoreField(upscaleSession, "picture");
  const [pictureError, setPictureError] = useStoreField(upscaleSession, "pictureError");
  const [scale, setScale] = useStoreField(upscaleSession, "scale");
  const [method, setMethod] = useStoreField(upscaleSession, "method");
  const [run, setRun] = useStoreField(upscaleSession, "run");
  // Just for this visit.
  const [saved, setSaved] = useState<Record<AiMethod, boolean>>({ "ai-quick": false, "ai-best": false });
  const [saving, setSaving] = useState<Partial<Record<AiMethod, number>>>({});
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [now, setNow] = useState(0);
  const [zoom, setZoom] = useState({ scale: 1, fit: false });
  const [encoding, setEncoding] = useState<OutputType | null>(null);
  const online = useOnline();

  const zoomRef = useRef<ZoomCompareHandle>(null);

  // After a refresh the picture is gone: say so (once) instead of a blank page.
  useEffect(() => {
    if (!upscaleSession.get().picture && takeLostWorkNote("upscale")) {
      upscaleSession.set((s) => ({ ...s, pictureError: LOST_WORK_MESSAGE }));
    }
  }, []);
  const hasWork = !!picture;
  useEffect(() => {
    noteHasWork("upscale", hasWork);
  }, [hasWork]);

  // What this device can do, and which AI options are already saved.
  useEffect(() => {
    let alive = true;
    detectCapabilities().then((c) => alive && setCaps(c));
    Promise.all([isSaved("ai-quick"), isSaved("ai-best")]).then(
      ([quick, best]) => alive && setSaved({ "ai-quick": quick, "ai-best": best }),
    );
    return () => {
      alive = false;
    };
  }, []);

  // Note: no clean-up when leaving the page. Next.js only hides this page,
  // and the picture, result and any running upscale should be here when
  // the person comes back. Memory is freed when they replace or clear it.

  // Tick once a second while working, for the time-left estimate.
  const running = run.phase === "running";
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  async function choosePicture(files: File[]) {
    const file = files[0];
    if (!file) return;
    clearUpscaleSession();
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const { width, height } = bitmap;
      bitmap.close();
      setPicture({ file, url: upscaleLinks.make(file), width, height });
    } catch {
      setPictureError(ERROR_TEXT.broken);
    }
  }

  function start() {
    if (!picture) return;
    clearUpscaleResult();
    const startedAt = Date.now();
    setNow(startedAt);
    setRun({ phase: "running", stage: "starting", done: 0, total: 0, download: null, startedAt, enlargingSince: null });
    const usedMethod = method;
    const usedScale = scale;

    // Progress and the result go to the session store, so they arrive even
    // if the person is on another page at the time.
    setUpscaleJob(new UpscaleJob(picture.file, usedMethod, usedScale, {
      onStage: (stage) =>
        setRun((r) =>
          r.phase === "running"
            ? { ...r, stage, enlargingSince: stage === "enlarging" ? Date.now() : r.enlargingSince }
            : r,
        ),
      onDownload: (loaded, total) =>
        setRun((r) => (r.phase === "running" ? { ...r, download: { loaded, total } } : r)),
      onProgress: (done, total) => setRun((r) => (r.phase === "running" ? { ...r, done, total } : r)),
      onDone: (result) => {
        if (usedMethod !== "standard") setSaved((s) => ({ ...s, [usedMethod]: true }));
        setRun({
          phase: "done",
          result,
          url: upscaleLinks.make(result.blob),
          method: usedMethod,
          scale: usedScale,
          tookMs: Date.now() - startedAt,
        });
      },
      onError: (error) => setRun({ phase: "error", error }),
    }));
  }

  function cancel() {
    setUpscaleJob(null);
    setRun({ phase: "idle", message: "Cancelled. Nothing was changed." });
  }

  async function download(format: OutputType) {
    if (run.phase !== "done" || !picture) return;
    const name = outputName(picture.file.name, format === "png" ? "png" : "jpg", `upscaled-${run.scale}x`);
    if (format === "png") {
      downloadBlob(run.result.blob, name);
      return;
    }
    setEncoding(format);
    const blob = await reencode(run.result.blob, format);
    setEncoding(null);
    if (blob) downloadBlob(blob, name);
  }

  function saveForOffline(m: AiMethod) {
    setSaving((s) => ({ ...s, [m]: 0 }));
    const { done } = prepareOffline(m, (loaded, total) =>
      setSaving((s) => ({ ...s, [m]: total > 0 ? loaded / total : 0 })),
    );
    done.then((ok) => {
      setSaving((s) => {
        const next = { ...s };
        delete next[m];
        return next;
      });
      if (ok) setSaved((s) => ({ ...s, [m]: true }));
    });
  }

  // ---------- Derived ----------

  const available = (m: UpscaleMethod) => m === "standard" || saved[m] || online;
  const size = picture ? checkSize(picture.width, picture.height, scale) : null;
  const out = picture ? outputSize(picture.width, picture.height, scale) : null;
  const canStart = !!picture && available(method) && size?.level !== "too-big" && run.phase !== "running";

  let progress = 0;
  let eta: string | null = null;
  if (run.phase === "running") {
    if (run.stage === "downloading" && run.download && run.download.total > 0) {
      progress = run.download.loaded / run.download.total;
    } else if (run.total > 0) {
      progress = run.done / run.total;
      const elapsed = now - (run.enlargingSince ?? run.startedAt);
      if (run.done >= 2 && elapsed > 1500) eta = timeLeft((elapsed / run.done) * (run.total - run.done));
      else eta = "Working out how long this will take…";
    }
  }

  return (
    <div className="space-y-6">
      {/* ---------- Picture ---------- */}
      {!picture ? (
        <div>
          <Dropzone onFiles={choosePicture} accepted={["jpg", "png", "webp"]} maxBytes={IMAGE_MAX_FILE_BYTES} multiple={false} />
          {pictureError && (
            <p role="alert" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {pictureError}
            </p>
          )}
        </div>
      ) : (
        <section className="flex items-center gap-4 rounded-2xl border border-zinc-200 bg-white p-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- local blob: URL */}
          <img src={picture.url} alt="" className="size-14 shrink-0 rounded-lg bg-zinc-100 object-cover" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-zinc-900">{picture.file.name}</p>
            <p className="text-sm tabular-nums text-zinc-500">
              {picture.width}×{picture.height}
            </p>
          </div>
          <button
            type="button"
            onClick={clearUpscaleSession}
            title="Forget this picture and its result (stops any upscale in progress)"
            className="shrink-0 rounded-lg px-3 py-2 text-sm text-zinc-500 transition hover:text-zinc-900"
          >
            Start over
          </button>
        </section>
      )}

      {/* ---------- Settings ---------- */}
      <section className="space-y-6 rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-zinc-900">How much bigger?</h2>
          <div role="radiogroup" aria-label="How much bigger" className="mt-3 inline-flex rounded-xl border border-zinc-200 p-1">
            {([2, 4] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={scale === s}
                disabled={run.phase === "running"}
                onClick={() => setScale(s)}
                className={`rounded-lg px-5 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-accent ${
                  scale === s ? "bg-accent text-white" : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                {s}x
              </button>
            ))}
          </div>
          {picture && out && (
            <p className="mt-2 text-sm tabular-nums text-zinc-500">
              {picture.width}×{picture.height} → <span className="font-medium text-zinc-900">{out.width}×{out.height}</span>
            </p>
          )}
        </div>

        <div>
          <h2 className="text-base font-semibold tracking-tight text-zinc-900">How should we enlarge it?</h2>
          {!online && (
            <p className="mt-1 text-sm text-zinc-500">
              You&apos;re offline. Options saved on this device still work.
            </p>
          )}
          <div role="radiogroup" aria-label="Enlarging method" className="mt-3 grid gap-2 sm:grid-cols-3">
            {METHODS.map((m) => {
              const usable = available(m.id);
              const active = method === m.id;
              const ai = m.id === "standard" ? null : (m.id as AiMethod);
              const slowHere =
                caps && ((m.id === "ai-best" && !caps.webgpu) || (m.id === "ai-quick" && !caps.webgl));
              return (
                <div
                  key={m.id}
                  className={`flex flex-col rounded-xl border transition ${
                    !usable
                      ? "border-zinc-200 bg-zinc-50 opacity-60"
                      : active
                        ? "border-accent bg-accent-soft/50"
                        : "border-zinc-200 hover:border-zinc-300"
                  }`}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={!usable || run.phase === "running"}
                    onClick={() => setMethod(m.id)}
                    className="flex-1 rounded-xl px-4 pt-3 pb-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed"
                  >
                    <span className={`block text-sm font-semibold ${active && usable ? "text-accent-strong" : "text-zinc-900"}`}>
                      {m.name}
                    </span>
                    <span className="mt-1 block text-xs leading-relaxed text-zinc-500">{m.description}</span>
                    {slowHere && (
                      <span className="mt-1.5 block text-xs text-amber-800">
                        {m.id === "ai-best"
                          ? "This browser can't use your graphics chip for this, so it may take several minutes."
                          : "This browser can't use your graphics chip for this, so it may be slow."}
                      </span>
                    )}
                  </button>
                  <div className="px-4 pb-3 text-xs">
                    {!ai ? (
                      <span className="text-zinc-500">✓ Ready, nothing to download</span>
                    ) : saved[ai] ? (
                      <span className="text-emerald-700">✓ Ready offline</span>
                    ) : saving[ai] !== undefined ? (
                      <span className="flex items-center gap-1.5 text-zinc-500">
                        <Spinner className="size-3" /> Saving… {Math.round((saving[ai] ?? 0) * 100)}%
                      </span>
                    ) : !online ? (
                      <span className="text-zinc-600">Connect to the internet once to use this.</span>
                    ) : (
                      <span className="text-zinc-500">
                        One-time download, {DOWNLOAD_LABEL[ai]} ·{" "}
                        <button
                          type="button"
                          onClick={() => saveForOffline(ai)}
                          className="font-medium text-accent-strong underline-offset-2 hover:underline"
                        >
                          Save for offline
                        </button>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {picture && size && size.level !== "fine" && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <p className="flex-1">
              {size.level === "slow"
                ? "This is a big one: it may take a while and use a lot of memory. If things slow down, close other tabs or choose 2x."
                : size.suggestion === "use-2x"
                  ? "This picture is too big to make 4x bigger safely in your browser. 2x will work."
                  : "This picture is too big to enlarge safely in your browser. Try a smaller copy of it."}
            </p>
            {size.level === "too-big" && size.suggestion === "use-2x" && (
              <button
                type="button"
                onClick={() => setScale(2)}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-medium text-amber-900 hover:border-amber-400"
              >
                Switch to 2x
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={start}
            disabled={!canStart}
            className="rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-strong disabled:opacity-50"
          >
            {run.phase === "done" ? "Upscale again" : "Upscale"}
          </button>
          {!picture && <p className="text-sm text-zinc-500">Add a picture first.</p>}
          {picture && !available(method) && (
            <p className="text-sm text-zinc-500">This option needs the internet once. Choose Standard to continue offline.</p>
          )}
        </div>
      </section>

      {/* ---------- Progress ---------- */}
      {run.phase === "running" && (
        <section aria-live="polite" className="rounded-2xl border border-zinc-200 bg-white p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-zinc-900">{STAGE_TEXT[run.stage]}</p>
            <p className="text-sm tabular-nums text-zinc-500">{Math.round(progress * 100)}%</p>
          </div>
          <div
            role="progressbar"
            aria-label="Upscaling progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            className="mt-3 h-2 overflow-hidden rounded-full bg-zinc-100"
          >
            <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${progress * 100}%` }} />
          </div>
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-sm text-zinc-500">{eta ?? " "}</p>
            <button
              type="button"
              onClick={cancel}
              className="rounded-lg border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-900 transition hover:border-zinc-300"
            >
              Cancel
            </button>
          </div>
        </section>
      )}

      {run.phase === "idle" && run.message && <p className="text-sm text-zinc-500">{run.message}</p>}

      {run.phase === "error" && (
        <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {ERROR_TEXT[run.error]}
        </p>
      )}

      {/* ---------- Result ---------- */}
      {run.phase === "done" && picture && (
        <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white">
          <div className="flex flex-wrap items-center gap-3 border-b border-zinc-100 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-zinc-900">
                {run.result.width}×{run.result.height}
              </p>
              <p className="text-xs text-zinc-500">
                {METHOD_NAME[run.method]} · {run.scale}x · done in {duration(run.tookMs)}
                {BACKEND_TEXT[run.result.backend] ? `, ${BACKEND_TEXT[run.result.backend]}` : ""}
              </p>
            </div>
            <ZoomButtons
              buttons={[
                { label: "Fit", active: zoom.fit, onClick: () => zoomRef.current?.fit() },
                { label: "100%", active: Math.abs(zoom.scale - 1) < 0.005, onClick: () => zoomRef.current?.zoomTo(1) },
                { label: "200%", active: Math.abs(zoom.scale - 2) < 0.005, onClick: () => zoomRef.current?.zoomTo(2) },
              ]}
            />
            <span className="w-11 text-xs tabular-nums text-zinc-500">{Math.round(zoom.scale * 100)}%</span>
          </div>

          <ZoomCompare
            key={run.url}
            ref={zoomRef}
            className="h-[65vh]"
            beforeSrc={picture.url}
            afterSrc={run.url}
            beforeAlt={`Original ${picture.file.name}`}
            afterAlt={`Upscaled ${picture.file.name}`}
            width={run.result.width}
            height={run.result.height}
            initialZoom={1}
            onScaleChange={(s, fit) => setZoom({ scale: s, fit })}
            beforeLabel={<>Original · {run.result.originalWidth}×{run.result.originalHeight}</>}
            afterLabel={<>Upscaled · {run.result.width}×{run.result.height}</>}
          />

          <div className="flex flex-wrap items-center gap-3 border-t border-zinc-100 px-4 py-3">
            <p className="flex-1 text-xs text-zinc-400">
              Starts zoomed in so you can see the difference. Scroll or pinch to zoom, drag to look around.
            </p>
            <button
              type="button"
              onClick={() => download("png")}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-strong"
            >
              Download PNG
            </button>
            <button
              type="button"
              onClick={() => download("jpeg")}
              disabled={encoding !== null}
              className="flex items-center gap-2 rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-900 transition hover:border-zinc-300 disabled:opacity-60"
            >
              {encoding === "jpeg" && <Spinner className="size-4" />}
              Download JPG
            </button>
          </div>
        </section>
      )}

      <p className="text-xs leading-relaxed text-zinc-400">
        Everything happens on your device. Your picture is never uploaded. AI – Best uses{" "}
        <a href="/models/real-esrgan/LICENSE" className="underline underline-offset-2 hover:text-zinc-600">
          Real-ESRGAN
        </a>{" "}
        by Xintao Wang (BSD-3-Clause). AI – Quick uses{" "}
        <a href="/models/esrgan-slim/LICENSE" className="underline underline-offset-2 hover:text-zinc-600">
          UpscalerJS
        </a>{" "}
        by Kevin Scott (MIT). AI runs with{" "}
        <a href="/models/onnxruntime/LICENSE" className="underline underline-offset-2 hover:text-zinc-600">
          ONNX Runtime
        </a>{" "}
        (MIT) and TensorFlow.js (Apache-2.0).
      </p>
    </div>
  );
}
