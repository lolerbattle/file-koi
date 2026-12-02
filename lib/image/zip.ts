export type ZipEntry = { name: string; blob: Blob };

/**
 * Bundles files into one .zip in the browser. The zip library is only
 * downloaded when someone actually clicks "Download all".
 */
export async function makeZip(entries: ZipEntry[]): Promise<Blob> {
  const { zip } = await import("fflate");

  const files: Record<string, Uint8Array> = {};
  const names = uniqueNames(entries.map((e) => e.name));
  for (let i = 0; i < entries.length; i++) {
    files[names[i]] = new Uint8Array(await entries[i].blob.arrayBuffer());
  }

  // Pictures are already compressed, so store them as-is (level 0):
  // squeezing them again would be slow and save almost nothing.
  const data = await new Promise<Uint8Array>((resolve, reject) => {
    zip(files, { level: 0 }, (err, out) => (err ? reject(err) : resolve(out)));
  });
  return new Blob([data as Uint8Array<ArrayBuffer>], { type: "application/zip" });
}

/** "photo.jpg", "photo.jpg" → "photo.jpg", "photo (2).jpg" */
export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    if (!used.has(name.toLowerCase())) {
      used.add(name.toLowerCase());
      return name;
    }
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    let n = 2;
    while (used.has(`${base} (${n})${ext}`.toLowerCase())) n++;
    const unique = `${base} (${n})${ext}`;
    used.add(unique.toLowerCase());
    return unique;
  });
}

/** "holiday.HEIC" + "jpg" → "holiday-compressed.jpg" */
export function outputName(original: string, ext: string, suffix = "compressed"): string {
  const dot = original.lastIndexOf(".");
  const base = dot > 0 ? original.slice(0, dot) : original;
  return `${base}-${suffix}.${ext}`;
}

/** Starts a download of a Blob in the browser. */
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
