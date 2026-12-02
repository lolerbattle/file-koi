"use client";

import { useEffect, useState } from "react";
import Dropzone from "@/components/Dropzone";
import { createFilePolicy } from "@/lib/files";
import { useStore } from "@/lib/image/sessionStore";
import { startAutosave } from "@/lib/annotate/autosave";
import { openDocument, restoreSaved } from "@/lib/annotate/open";
import { annotateSession } from "@/lib/annotate/session";
import Editor from "./_components/Editor";
import Spinner from "./_components/Spinner";

const policy = createFilePolicy(["pdf", "jpg", "png", "webp", "heic"]);

export default function AnnotateTool() {
  const s = useStore(annotateSession);
  const [restoring, setRestoring] = useState(false);

  // Bring back the file and marks saved on this device (e.g. after a refresh).
  useEffect(() => {
    startAutosave();
    if (annotateSession.get().status !== "empty") return;
    let active = true;
    queueMicrotask(() => active && setRestoring(true));
    void restoreSaved().finally(() => {
      if (active) setRestoring(false);
    });
    return () => {
      active = false;
    };
  }, []);

  if (s.status === "ready" && s.doc) return <Editor />;

  return (
    <div className="mx-auto max-w-3xl py-8 sm:py-12">
      <h1 className="text-4xl font-semibold tracking-[-0.03em] text-zinc-900 sm:text-5xl">Annotate</h1>
      <p className="mt-3 text-lg text-zinc-500">
        Highlight, underline, add notes, draw and type on PDFs and pictures, then download a marked-up copy. Your
        file never leaves your device.
      </p>
      <div className="mt-10 space-y-4">
        {s.status !== "opening" && (
          <Dropzone policy={policy} multiple={false} onFiles={(files) => void openDocument(files[0])} />
        )}
        {s.status === "opening" && (
          <p className="flex items-center gap-2 rounded-2xl border border-zinc-200 bg-white px-4 py-6 text-sm text-zinc-500">
            <Spinner className="size-4" /> {restoring ? "Bringing back your last file…" : "Opening your file…"}
          </p>
        )}
        {s.notice && (
          <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {s.notice}
          </p>
        )}
        <p className="text-xs text-zinc-500">
          Your work is saved in this browser as you go, so you can close the tab and come back later. Only your most
          recent file is kept.
        </p>
      </div>
    </div>
  );
}
