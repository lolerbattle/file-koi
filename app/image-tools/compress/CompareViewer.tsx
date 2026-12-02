"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { CloseIcon } from "@/components/icons";
import { formatBytes } from "@/lib/format";
import Spinner from "../_components/Spinner";
import ZoomCompare, { ZoomButtons, type ZoomCompareHandle } from "../_components/ZoomCompare";
import AnimatedBytes from "./AnimatedBytes";

export type ViewerItem = {
  id: string;
  name: string;
  originalSize: number;
  beforeSrc: string;
  afterSrc: string;
  /** Size of the original picture; both sides are shown at this size. */
  width: number;
  height: number;
  /** Size to show for the compressed side: exact, estimated, or unknown. */
  compressed: { size: number; approx: boolean; kept: boolean } | null;
  /** A new version is being made (e.g. the quality slider just moved). */
  working: boolean;
  download: { url: string; name: string } | null;
};

type Props = {
  items: ViewerItem[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  quality: number;
  qualityMin: number;
  qualityMax: number;
  qualityDisabled: boolean;
  onQuality: (quality: number) => void;
};

/**
 * Full-screen before/after viewer for Compress, with zoom, previous/next
 * and a live quality slider.
 */
export default function CompareViewer({
  items,
  index,
  onIndex,
  onClose,
  quality,
  qualityMin,
  qualityMax,
  qualityDisabled,
  onQuality,
}: Props) {
  const item = items[index];
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const zoomRef = useRef<ZoomCompareHandle>(null);
  const downOnBackdrop = useRef(false);
  const [zoom, setZoom] = useState({ scale: 1, fit: true });

  // Open as a modal (moves focus in, makes the page behind inert) and
  // stop the page behind from scrolling without losing its position.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    // Start on the Close button, so Esc/Enter/Tab all behave as expected.
    closeRef.current?.focus();
    const html = document.documentElement;
    const before = { overflow: html.style.overflow, paddingRight: html.style.paddingRight };
    const scrollbar = window.innerWidth - html.clientWidth;
    html.style.overflow = "hidden";
    if (scrollbar > 0) html.style.paddingRight = `${scrollbar}px`;
    return () => {
      dialog.close();
      html.style.overflow = before.overflow;
      html.style.paddingRight = before.paddingRight;
    };
  }, []);

  function goTo(next: number) {
    if (next < 0 || next >= items.length || next === index) return;
    onIndex(next); // the picture view resets itself (it's keyed by picture)
  }

  function onDialogKey(e: KeyboardEvent) {
    const el = e.target as HTMLElement;
    if (el.closest("[data-divider]") || el.tagName === "INPUT" || el.tagName === "SELECT") return;
    if (e.key === "ArrowLeft") goTo(index - 1);
    else if (e.key === "ArrowRight") goTo(index + 1);
    else if (e.key === "+" || e.key === "=") zoomRef.current?.zoomBy(1.25);
    else if (e.key === "-" || e.key === "_") zoomRef.current?.zoomBy(1 / 1.25);
    else if (e.key === "0") zoomRef.current?.fit();
    else return;
    e.preventDefault();
  }

  const zoomButtons = [
    { label: "Fit", active: zoom.fit, onClick: () => zoomRef.current?.fit() },
    { label: "100%", active: Math.abs(zoom.scale - 1) < 0.005, onClick: () => zoomRef.current?.zoomTo(1) },
    { label: "200%", active: Math.abs(zoom.scale - 2) < 0.005, onClick: () => zoomRef.current?.zoomTo(2) },
  ];

  const c = item.compressed;
  const pct = Math.round(quality * 100);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault(); // Esc: let the page close it, so state stays in sync
        onClose();
      }}
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnBackdrop.current) onClose();
      }}
      onKeyDown={onDialogKey}
      className="fixed inset-0 m-0 h-dvh max-h-none w-dvw max-w-none bg-transparent p-2 backdrop:bg-zinc-950/70 sm:p-6"
    >
      <div className="mx-auto flex h-full max-w-[1600px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* ---------- Top bar ---------- */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-zinc-100 px-4 py-3">
          {/* On phones: name, Download, Close on top; zoom buttons on a second row. */}
          <div className="order-1 min-w-0 flex-1">
            <h2 id={titleId} className="truncate text-sm font-semibold text-zinc-900">
              {item.name}
            </h2>
            {items.length > 1 && (
              <p className="text-xs text-zinc-500">
                {index + 1} of {items.length}
              </p>
            )}
          </div>

          <div className="order-4 flex basis-full items-center gap-3 sm:order-2 sm:basis-auto">
            <ZoomButtons buttons={zoomButtons} />
            <span className="w-11 text-xs tabular-nums text-zinc-500 sm:text-right" aria-live="polite">
              {Math.round(zoom.scale * 100)}%
            </span>
          </div>

          {item.download ? (
            <a
              href={item.download.url}
              download={item.download.name}
              className="order-2 shrink-0 rounded-lg border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-900 transition hover:border-zinc-300 sm:order-3"
            >
              Download
            </a>
          ) : (
            <button
              type="button"
              disabled
              aria-label="Download (getting it ready)"
              className="relative order-2 shrink-0 cursor-wait rounded-lg border border-zinc-200 px-3 py-1.5 text-sm font-medium text-zinc-400 sm:order-3"
            >
              <span className="invisible">Download</span>
              <span className="absolute inset-0 flex items-center justify-center">
                <Spinner className="size-4" />
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            ref={closeRef}
            aria-label="Close"
            className="order-3 shrink-0 rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-accent sm:order-4"
          >
            <CloseIcon className="size-5" />
          </button>
        </div>

        {/* ---------- Picture ---------- */}
        <ZoomCompare
          key={item.id}
          ref={zoomRef}
          className="flex-1"
          beforeSrc={item.beforeSrc}
          afterSrc={item.afterSrc}
          beforeAlt={`Original ${item.name}`}
          afterAlt={`Compressed ${item.name}`}
          width={item.width}
          height={item.height}
          onScaleChange={(scale, fit) => setZoom({ scale, fit })}
          beforeLabel={<>Original · {formatBytes(item.originalSize)}</>}
          afterLabel={
            <>
              {item.working && <Spinner className="size-3" />}
              Compressed ·{" "}
              {c ? (
                c.kept ? (
                  "kept original"
                ) : (
                  <span>
                    {c.approx && "~"}
                    <AnimatedBytes value={c.size} animate={!c.approx} />
                  </span>
                )
              ) : (
                "working…"
              )}
            </>
          }
        >
          {items.length > 1 && (
            <>
              <ArrowButton side="left" disabled={index === 0} onClick={() => goTo(index - 1)} />
              <ArrowButton side="right" disabled={index === items.length - 1} onClick={() => goTo(index + 1)} />
            </>
          )}
        </ZoomCompare>

        {/* ---------- Bottom bar: quality ---------- */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-zinc-100 px-4 py-3">
          <div className={`flex min-w-[260px] flex-1 items-center gap-3 ${qualityDisabled ? "opacity-50" : ""}`}>
            <label htmlFor="viewer-quality" className="text-sm font-medium text-zinc-900">
              Quality
            </label>
            <span className="hidden text-xs text-zinc-500 sm:inline">Smaller file</span>
            <input
              id="viewer-quality"
              type="range"
              min={qualityMin}
              max={qualityMax}
              step={1}
              value={pct}
              disabled={qualityDisabled}
              aria-valuetext={`${pct}% quality`}
              onChange={(e) => onQuality(Number(e.target.value) / 100)}
              className="min-w-0 flex-1 accent-accent disabled:cursor-not-allowed"
            />
            <span className="hidden text-xs text-zinc-500 sm:inline">Better quality</span>
            <span className="w-10 text-right text-sm font-semibold tabular-nums text-zinc-900">
              {qualityDisabled ? "—" : `${pct}%`}
            </span>
          </div>
          <p className="text-xs text-zinc-400">
            {qualityDisabled
              ? "PNG keeps every detail, so quality can't be changed."
              : "Scroll or pinch to zoom · drag to look around"}
            {items.length > 1 && " · ← → for other pictures"}
          </p>
        </div>
      </div>
    </dialog>
  );
}

function ArrowButton({
  side,
  disabled,
  onClick,
}: {
  side: "left" | "right";
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={side === "left" ? "Previous picture" : "Next picture"}
      className={`absolute top-1/2 z-10 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-zinc-700 shadow-md transition hover:bg-white disabled:opacity-0 ${
        side === "left" ? "left-3" : "right-3"
      }`}
    >
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={side === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
      </svg>
    </button>
  );
}
