/**
 * Safe, bounded reads from a Blob. Detection never loads a whole file:
 * every read goes through here, is capped in size, and turns any error
 * into `null` instead of throwing.
 */

/** Largest single read detection will ever make (2 MiB). */
export const MAX_READ_BYTES = 2 * 1024 * 1024;

export async function readRange(
  blob: Blob,
  start: number,
  end: number,
): Promise<Uint8Array | null> {
  try {
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end < start ||
      end - start > MAX_READ_BYTES
    ) {
      return null;
    }
    if (end === start) return new Uint8Array(0);
    const buffer = await blob.slice(start, end).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}
