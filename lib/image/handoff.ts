/**
 * Passes a file from one image tool to another (e.g. "Compress this" after
 * cropping) without uploading anything. It lives in memory only, so it
 * survives moving between pages but not a full page reload.
 */
let waiting: File | null = null;

export function handOff(file: File): void {
  waiting = file;
}

/** Takes the waiting file, if any (it's only given out once). */
export function takeHandOff(): File | null {
  const file = waiting;
  waiting = null;
  return file;
}
