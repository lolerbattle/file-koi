"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useStore } from "@/lib/image/sessionStore";
import { exportNotes } from "@/lib/annotate/actions";
import { ask, resetWorker } from "@/lib/annotate/client";
import { annotatedName, downloadBlob } from "@/lib/annotate/download";
import type { ImageFormat, SaveMode, SaveNote, WorkerFailure } from "@/lib/annotate/exportTypes";
import { annotateRuntime, annotateSession } from "@/lib/annotate/session";
import AnchoredPanel from "./AnchoredPanel";
import { DownloadIcon, Icon } from "./icons";
import Spinner from "./Spinner";

const FAILURES: Record<WorkerFailure | "timeout", string> = {
  protected:
    "This PDF has protection settings that stop changes being saved. Remove the protection (for example by using “Print to PDF”), then try again.",
  broken: "Something went wrong while making your file.",
  "too-big": "This picture is too big to save here. Try a smaller copy.",
  "heic-failed": "We couldn't read this HEIC photo again to save it. Try saving it as a JPG first.",
  "out-of-memory": "Your browser ran out of memory while making your file. Try closing some tabs, then try again.",
  timeout: "Making your file is taking far too long, so we stopped.",
};

const NOTES: Record<SaveNote, string> = {
  "unsupported-characters":
    "Some characters in your text boxes (like emoji or non-Latin letters) can't be shown in a PDF's standard font, so they appear as “?” on the page.",
};

/** Give up on a save after this long (a 250-page PDF takes a few seconds). */
const SAVE_TIMEOUT_MS = 3 * 60_000;

type ChoiceId = SaveMode | ImageFormat | "notes";
type Choice = { id: ChoiceId; title: string; detail: string };
type Status =
  | { kind: "idle" }
  | { kind: "busy"; choice: Choice }
  | { kind: "done"; name: string; note?: string }
  | { kind: "error"; choice: Choice; text: string };

export default function DownloadMenu() {
  const s = useStore(annotateSession);
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const button = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();

  // "Downloaded" shows briefly, then the button goes back to normal.
  useEffect(() => {
    if (status.kind !== "done" || status.note) return;
    const t = setTimeout(() => setStatus({ kind: "idle" }), 3000);
    return () => clearTimeout(t);
  }, [status]);

  // Opening the menu puts the keyboard on the first option.
  useEffect(() => {
    if (open) items.current[0]?.focus({ preventScroll: true });
  }, [open]);

  if (!s.doc) return null;
  const doc = s.doc;
  const isPdf = doc.kind === "pdf";
  const busy = status.kind === "busy";

  const choices: Choice[] = [
    ...(isPdf
      ? [
          {
            id: "editable" as const,
            title: "Editable PDF",
            detail: "Your highlights, notes and drawings stay editable in Acrobat, Preview and Edge.",
          },
          {
            id: "flat" as const,
            title: "Flattened PDF",
            detail: "Everything is drawn into the pages, so everyone sees it the same way. Notes show as icons without their text.",
          },
        ]
      : [
          { id: "png" as const, title: "PNG picture", detail: `Best quality, full size (${doc.pixelWidth} × ${doc.pixelHeight} px). Bigger file.` },
          { id: "jpeg" as const, title: "JPG picture", detail: "Smaller file, great for photos." },
        ]),
    {
      id: "notes",
      title: "Notes summary (.md)",
      detail: "All your highlights and notes as text, grouped by label and page. Handy for revision or an AI chat.",
    },
  ];

  async function run(choice: Choice) {
    setOpen(false);
    button.current?.focus({ preventScroll: true });

    if (choice.id === "notes") {
      const n = exportNotes();
      setStatus(
        n === 0
          ? { kind: "done", name: "", note: "There are no highlights or notes yet, so the summary is empty." }
          : { kind: "done", name: "notes" },
      );
      return;
    }

    const file = annotateRuntime.file;
    if (!file) {
      setStatus({ kind: "error", choice, text: "The file isn't loaded any more. Open it again, then try again." });
      return;
    }
    setStatus({ kind: "busy", choice });
    // A snapshot: the marks on screen are never changed by saving, whatever happens.
    const { annotations, labels } = annotateSession.get();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const request = isPdf
        ? ask({ type: "save-pdf", file, mode: choice.id as SaveMode, pages: doc.pages, annotations, labels })
        : ask({ type: "save-image", file, format: choice.id as ImageFormat, page: doc.pages[0], annotations, labels });
      const timeout = new Promise<"timeout">((r) => (timer = setTimeout(() => r("timeout"), SAVE_TIMEOUT_MS)));
      const res = await Promise.race([request, timeout]);
      if (res === "timeout") {
        resetWorker(); // don't leave it stuck for the next try
        setStatus({ kind: "error", choice, text: FAILURES.timeout });
      } else if (res.type === "error") {
        setStatus({ kind: "error", choice, text: FAILURES[res.reason] });
      } else if (res.type === "saved") {
        const ext = isPdf ? "pdf" : choice.id === "png" ? "png" : "jpg";
        const name = annotatedName(doc.name, ext);
        downloadBlob(res.blob, name);
        setStatus({ kind: "done", name, note: res.notes.length ? res.notes.map((n) => NOTES[n]).join(" ") : undefined });
      } else {
        setStatus({ kind: "error", choice, text: FAILURES.broken });
      }
    } catch {
      setStatus({ kind: "error", choice, text: FAILURES["out-of-memory"] });
    } finally {
      clearTimeout(timer);
    }
  }

  // Arrow keys move between options; Home/End jump; Tab closes.
  const onMenuKey = (e: React.KeyboardEvent) => {
    const list = items.current.filter((b): b is HTMLButtonElement => !!b);
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => list[(n + list.length) % list.length]?.focus();
    if (e.key === "ArrowDown") { e.preventDefault(); go(i + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); go(i - 1); }
    else if (e.key === "Home") { e.preventDefault(); go(0); }
    else if (e.key === "End") { e.preventDefault(); go(list.length - 1); }
    else if (e.key === "Tab") setOpen(false);
  };

  const label =
    status.kind === "busy" ? "Preparing…" : status.kind === "done" && !status.note && status.name ? "Downloaded" : "Download";

  return (
    <div className="relative">
      <button
        ref={button}
        type="button"
        onClick={() => {
          if (busy) return;
          if (status.kind !== "idle") setStatus({ kind: "idle" });
          setOpen(!open);
        }}
        onKeyDown={(e) => {
          if (!busy && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-busy={busy}
        className="inline-flex h-9 min-w-[7.5rem] items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-sm font-medium whitespace-nowrap text-white transition hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-wait disabled:opacity-80"
      >
        {status.kind === "busy" ? (
          <Spinner className="size-4" />
        ) : label === "Downloaded" ? (
          <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
            <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <Icon className="size-4">{DownloadIcon}</Icon>
        )}
        {label}
      </button>
      {/* Read out progress for screen readers. */}
      <span className="sr-only" aria-live="polite">
        {status.kind === "busy" ? `Preparing your ${status.choice.title}…` : status.kind === "done" && status.name ? `Downloaded ${status.name === "notes" ? "your notes" : status.name}` : ""}
      </span>

      {open && (
        <AnchoredPanel anchor={button} onClose={() => setOpen(false)} label="Download" role="menu" id={menuId} className="p-2">
          <div onKeyDown={onMenuKey}>
            {choices.map((c, i) => (
              <div key={c.id}>
                {c.id === "notes" && <div className="mx-3 my-1 border-t border-zinc-100" role="separator" />}
                <button
                  ref={(el) => {
                    items.current[i] = el;
                  }}
                  type="button"
                  role="menuitem"
                  onClick={() => void run(c)}
                  className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-zinc-50 focus-visible:bg-zinc-100 focus-visible:outline-none"
                >
                  <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center text-accent">
                    <Icon className="size-4">{DownloadIcon}</Icon>
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-zinc-900">{c.title}</span>
                    <span className="block text-xs text-zinc-500">{c.detail}</span>
                  </span>
                </button>
              </div>
            ))}
            {isPdf && doc.existingAnnotations ? (
              <p className="mx-3 mt-1 mb-2 rounded-lg bg-zinc-50 px-3 py-2 text-xs text-zinc-600">
                This PDF already had {doc.existingAnnotations} comment{doc.existingAnnotations === 1 ? "" : "s"} from another
                app. They&apos;re kept exactly as they were (still editable, even in a Flattened copy).
              </p>
            ) : null}
          </div>
        </AnchoredPanel>
      )}

      {status.kind === "error" && (
        <AnchoredPanel anchor={button} onClose={() => setStatus({ kind: "idle" })} label="Download problem" role="alert" className="p-4">
          <p className="text-sm font-semibold text-zinc-900">Your {status.choice.title} wasn&apos;t downloaded</p>
          <p className="mt-1 text-sm text-zinc-600">{status.text}</p>
          <p className="mt-1 text-xs text-zinc-500">Your marks are safe. Nothing has been lost.</p>
          <div className="mt-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setStatus({ kind: "idle" })}
              className="rounded-lg px-3 py-1.5 text-sm text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
            >
              Close
            </button>
            <button
              type="button"
              autoFocus
              onClick={() => void run(status.choice)}
              className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-strong"
            >
              Try again
            </button>
          </div>
        </AnchoredPanel>
      )}

      {status.kind === "done" && status.note && (
        <AnchoredPanel anchor={button} onClose={() => setStatus({ kind: "idle" })} label="Download note" role="status" className="p-4">
          {status.name && status.name !== "notes" && <p className="text-sm font-semibold text-zinc-900">Downloaded {status.name}</p>}
          <p className="mt-1 text-sm text-zinc-600">{status.note}</p>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={() => setStatus({ kind: "idle" })}
              className="rounded-lg px-3 py-1.5 text-sm text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
            >
              OK
            </button>
          </div>
        </AnchoredPanel>
      )}
    </div>
  );
}
