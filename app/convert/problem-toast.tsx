"use client";

import { useEffect, useState } from "react";
import { CloseIcon } from "@/components/icons";

export type Problem = {
  id: number;
  kind: "add" | "convert" | "zip";
  name: string;
  message: string;
  /** How many files this covers, when one message stands for several. */
  count?: number;
};

/** How long the toast stays up after its last change, unless paused. */
const AUTO_CLOSE_MS = 8000;

function titleFor(problems: Problem[]): string {
  const files = problems.reduce((sum, p) => sum + (p.count ?? 1), 0);
  const kinds = new Set(problems.map((p) => p.kind));
  if (kinds.size > 1) return "Some files had problems";
  const kind = problems[0]?.kind;
  if (kind === "zip") return "Couldn't create the zip";
  const verb = kind === "add" ? "added" : "converted";
  return files === 1
    ? `This file couldn't be ${verb}`
    : `${files} files couldn't be ${verb}`;
}

/**
 * A toast in the bottom-right corner (bottom edge on phones) listing what
 * went wrong. It doesn't block the page or take focus, closes itself after
 * a few seconds (paused while hovered or focused), and new problems join
 * the open toast instead of stacking.
 */
export default function ProblemToast({
  problems,
  onDismiss,
}: {
  problems: Problem[];
  /** Called when closed, with the id of the last problem that was shown. */
  onDismiss: (lastShownId: number) => void;
}) {
  const [paused, setPaused] = useState(false);
  const open = problems.length > 0;
  const lastShownId = problems.at(-1)?.id ?? 0;

  // Clears only what was on screen, so a problem arriving at the same
  // moment isn't lost; it then shows in a fresh toast.
  function dismiss() {
    setPaused(false);
    onDismiss(lastShownId);
  }

  // Restarts whenever problems are added, so new ones get the full time.
  useEffect(() => {
    if (!open || paused) return;
    const timer = setTimeout(() => onDismiss(lastShownId), AUTO_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [open, paused, lastShownId, onDismiss]);

  return (
    // Always present, so screen readers announce what appears inside it.
    <div
      aria-live="assertive"
      className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-end sm:inset-x-auto sm:right-6 sm:bottom-6"
    >
      {open && (
        <div
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false);
          }}
          className="pointer-events-auto w-full rounded-2xl border border-zinc-200 bg-white p-4 text-left shadow-[0_20px_50px_-15px_rgba(24,24,27,0.3)] transition duration-200 starting:translate-y-2 starting:opacity-0 sm:w-96"
        >
          <div className="flex items-start gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-600">
              <WarningIcon className="size-4" />
            </span>
            <p className="min-w-0 flex-1 pt-1 text-sm font-semibold text-zinc-900">
              {titleFor(problems)}
            </p>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Close"
              className="-mr-1 -mt-1 rounded-full p-1.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <CloseIcon className="size-4" />
            </button>
          </div>

          <ul className="mt-3 max-h-[min(20rem,45vh)] space-y-2 overflow-y-auto pl-11">
            {problems.map((p) => (
              <li key={p.id} className="text-sm leading-snug">
                {p.kind !== "zip" && (
                  <p className="truncate font-medium text-zinc-900">{p.name}</p>
                )}
                <p className="text-zinc-600">{p.message}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function WarningIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}
