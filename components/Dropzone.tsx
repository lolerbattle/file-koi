"use client";

import { useId, useRef, useState, type DragEvent } from "react";
import {
  FILE_TYPES,
  filenameForDisplay,
  getFileType,
  validateFile,
  type ErrorCode,
  type FilePolicy,
} from "@/lib/files";
import { MB, formatBytes } from "@/lib/format";
import { UploadIcon } from "./icons";

/** Preferred extension of every type on the master allowlist (lib/files). */
export const DEFAULT_ACCEPTED: string[] = FILE_TYPES.map((t) => t.extensions[0]);

// Extra extensions accepted as aliases of a badge, e.g. jpeg -> jpg.
// .htm is added by hand: HTML isn't on the lib/files allowlist, but pages
// that list "html" in `accepted` (the converter) should take .htm too.
const ALIASES: Record<string, string> = {
  ...Object.fromEntries(
    FILE_TYPES.flatMap((t) => t.extensions.slice(1).map((ext) => [ext, t.extensions[0]])),
  ),
  htm: "html",
};

const GB = 1024 * MB;

/** Per-file size limit when a page sets neither `maxBytes` nor `policy`. */
export const DEFAULT_MAX_BYTES = GB;

/** A size limit for messages: "1 GB", "50 MB". */
export function formatLimit(bytes: number): string {
  return bytes >= GB && bytes % GB === 0
    ? `${bytes / GB} GB`
    : `${Math.round(bytes / MB)} MB`;
}

export type RejectedFile = {
  file: File;
  /** "size" for empty or over-limit files, "type" for everything else. */
  reason: "type" | "size";
  /** The precise reason, e.g. "EXTENSION_MISMATCH". */
  code?: ErrorCode;
  /** A short, user-friendly explanation (never contains the filename). */
  message?: string;
};

type DropzoneProps = {
  /** Called with the files that passed validation. Nothing is uploaded. */
  onFiles: (files: File[]) => void;
  /** Called with the files that failed validation, and why. */
  onReject?: (rejected: RejectedFile[]) => void;
  /**
   * Checks each file's CONTENTS with lib/files (type, extension match,
   * filename, size) and drives the badges and size limit. When set,
   * `accepted` and `maxBytes` are ignored. Without it, only the
   * extension and size are checked.
   */
  policy?: FilePolicy;
  /** Maximum size per file, in bytes. Defaults to 1 GB. Ignored with `policy`. */
  maxBytes?: number;
  /** Allowed extensions, lowercase, without the dot. Ignored with `policy`. */
  accepted?: string[];
  multiple?: boolean;
  /** Show a message for rejected files. Defaults to true. */
  showErrors?: boolean;
};

type Problem = { name: string; message: string };

function extensionOf(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return ALIASES[ext] ?? ext;
}

export default function Dropzone({
  onFiles,
  onReject,
  policy,
  maxBytes = DEFAULT_MAX_BYTES,
  accepted = DEFAULT_ACCEPTED,
  multiple = true,
  showErrors = true,
}: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  // Batches are processed one after another so onFiles/onReject fire in
  // the order files were dropped, even though checking is asynchronous.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [dragging, setDragging] = useState(false);
  const [checking, setChecking] = useState(0);
  const [errors, setErrors] = useState<Problem[]>([]);
  const errorId = useId();

  const limit = policy ? policy.maxBytes : maxBytes;
  const maxLabel = formatLimit(limit);
  const badges = policy
    ? policy.allowed.map((id) => getFileType(id).extensions[0])
    : accepted;
  const acceptAttr = (
    policy
      ? policy.extensions
      : [...accepted, ...Object.keys(ALIASES).filter((a) => accepted.includes(ALIASES[a]))]
  )
    .map((ext) => `.${ext}`)
    .join(",");

  function report(ok: File[], rejected: RejectedFile[]) {
    setErrors(
      rejected.map(({ file, message }) => ({
        name: filenameForDisplay(file.name),
        message: message ?? "This file can't be used.",
      })),
    );
    if (rejected.length > 0) onReject?.(rejected);
    if (ok.length > 0) onFiles(ok);
  }

  /** Extension + size only (no policy). */
  function checkByExtension(incoming: File[]) {
    const ok: File[] = [];
    const rejected: RejectedFile[] = [];
    for (const file of incoming) {
      if (!accepted.includes(extensionOf(file.name))) {
        rejected.push({
          file,
          reason: "type",
          code: "UNSUPPORTED_TYPE",
          message: "This type of file isn't supported yet.",
        });
      } else if (file.size > maxBytes) {
        rejected.push({
          file,
          reason: "size",
          code: "TOO_LARGE",
          message: `This file is ${formatBytes(file.size)}, which is over the ${maxLabel} limit. Try a smaller copy.`,
        });
      } else {
        ok.push(file);
      }
    }
    report(ok, rejected);
  }

  /** Full content check with lib/files. validateFile never throws. */
  async function checkWithPolicy(incoming: File[], activePolicy: FilePolicy) {
    const results = await Promise.all(incoming.map((f) => validateFile(f, activePolicy)));
    const ok: File[] = [];
    const rejected: RejectedFile[] = [];
    results.forEach((result, i) => {
      const file = incoming[i];
      if (result.ok) {
        ok.push(file);
      } else {
        rejected.push({
          file,
          reason: result.code === "TOO_LARGE" || result.code === "EMPTY_FILE" ? "size" : "type",
          code: result.code,
          message: result.message,
        });
      }
    });
    report(ok, rejected);
  }

  function handleFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const incoming = multiple ? Array.from(list) : [list[0]];

    if (!policy) {
      checkByExtension(incoming);
      return;
    }

    const activePolicy = policy;
    setChecking((n) => n + 1);
    queue.current = queue.current
      .then(() => checkWithPolicy(incoming, activePolicy))
      .catch(() => {
        // Defensive: validation itself never throws, but a parent callback
        // might. Don't let one failure block later batches.
      })
      .finally(() => setChecking((n) => n - 1));
  }

  function onDragOver(e: DragEvent) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!dragging) setDragging(true);
  }

  function onDragLeave(e: DragEvent) {
    // Ignore leave events fired when moving between child elements.
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragging(false);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    handleFiles(e.dataTransfer.files);
  }

  const isChecking = checking > 0;

  return (
    <div>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        aria-busy={isChecking}
        aria-describedby={showErrors && errors.length > 0 ? errorId : undefined}
        className={`flex w-full flex-col items-center rounded-3xl border-2 border-dashed px-6 py-12 text-center shadow-[0_20px_50px_-30px_rgba(24,24,27,0.25)] transition focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent sm:py-14 ${
          dragging
            ? "border-accent bg-accent-soft/40"
            : "border-zinc-200 bg-white hover:border-zinc-300"
        }`}
      >
        <span
          className={`flex size-14 items-center justify-center rounded-2xl transition ${
            dragging ? "bg-accent text-white" : "bg-zinc-100 text-zinc-700"
          }`}
        >
          <UploadIcon className={`size-6 ${isChecking ? "animate-pulse" : ""}`} />
        </span>
        <span className="mt-5 text-lg font-semibold tracking-tight text-zinc-900">
          {dragging
            ? "Drop to add"
            : isChecking
              ? "Checking…"
              : multiple
                ? "Drop files here"
                : "Drop a file here"}
        </span>
        <span className="mt-2 text-sm text-zinc-500">
          or click to browse — up to {maxLabel} per file
        </span>
        <span className="mt-5 flex flex-wrap justify-center gap-1.5">
          {badges.map((ext) => (
            <span
              key={ext}
              className="rounded-md border border-zinc-200 bg-white px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-zinc-500"
            >
              {ext}
            </span>
          ))}
        </span>
      </button>

      <input
        ref={inputRef}
        type="file"
        accept={acceptAttr}
        multiple={multiple}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          handleFiles(e.target.files);
          // Reset so picking the same file again still fires onChange.
          e.target.value = "";
        }}
      />

      <div id={errorId} aria-live="polite">
        {showErrors && errors.length > 0 && (
          <ul className="mt-4 space-y-1.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm text-amber-900">
            {errors.map((p, i) => (
              <li key={`${p.name}-${i}`} className="break-words">
                <span className="font-medium">“{p.name}”</span> {p.message}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
