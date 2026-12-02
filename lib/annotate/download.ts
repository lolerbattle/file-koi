/** Saves a file to the person's device (nothing is uploaded). */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser a moment to start the download before freeing memory.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** "Report.pdf" -> "Report-annotated.pdf". */
export function annotatedName(original: string, ext: string): string {
  const base = original.replace(/\.[^.]+$/, "") || "file";
  return `${base}-annotated.${ext}`;
}
