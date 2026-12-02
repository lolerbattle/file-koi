"use client";

import { useState } from "react";
import Dropzone from "@/components/Dropzone";
import { FileIcon } from "@/components/icons";
import { createFilePolicy, FILE_TYPES } from "@/lib/files";
import { formatBytes } from "@/lib/format";

// The homepage accepts every type on the master allowlist.
const homePolicy = createFilePolicy(FILE_TYPES.map((t) => t.id));

/**
 * Holds the files chosen on the homepage. For now it only lists them;
 * nothing is uploaded or processed yet.
 */
export default function HomeDropzone() {
  const [files, setFiles] = useState<File[]>([]);

  return (
    <div>
      <Dropzone
        policy={homePolicy}
        onFiles={(added) => setFiles((prev) => [...prev, ...added])}
      />

      {files.length > 0 && (
        <div className="mt-4 rounded-2xl border border-zinc-200 bg-white p-4 text-left">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-zinc-900">
              {files.length} {files.length === 1 ? "file" : "files"} ready
            </p>
            <button
              type="button"
              onClick={() => setFiles([])}
              className="text-sm text-zinc-500 transition hover:text-zinc-900"
            >
              Clear
            </button>
          </div>
          <ul className="mt-3 divide-y divide-zinc-100">
            {files.map((file, i) => (
              <li
                key={`${file.name}-${file.lastModified}-${i}`}
                className="flex items-center gap-3 py-2 text-sm"
              >
                <FileIcon className="size-4 shrink-0 text-zinc-400" />
                <span className="min-w-0 flex-1 truncate text-zinc-700">
                  {file.name}
                </span>
                <span className="shrink-0 tabular-nums text-zinc-400">
                  {formatBytes(file.size)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
