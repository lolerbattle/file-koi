import { getFileType, isFileTypeId, type FileTypeId } from "./fileTypes";

/** Hard ceiling for any policy. A policy may lower it, never raise it. */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

export interface FilePolicy {
  /** The subset of the master allowlist this page accepts. */
  readonly allowed: readonly FileTypeId[];
  /** Every extension the allowed types use (lowercase, no dot). */
  readonly extensions: readonly string[];
  readonly maxBytes: number;
}

export interface FilePolicyOptions {
  /** Per-file limit in bytes. Defaults to, and may not exceed, 200 MB. */
  maxBytes?: number;
}

/**
 * Builds the set of types one page accepts, e.g.
 *   createFilePolicy(["webp", "jpg", "png", "heic"])
 * Only ids from the registry compile. Ids are also checked at runtime,
 * and a bad configuration throws — that's a developer mistake, not
 * something a user's file can trigger.
 */
export function createFilePolicy(
  allowed: readonly FileTypeId[],
  options: FilePolicyOptions = {},
): FilePolicy {
  if (!Array.isArray(allowed) || allowed.length === 0) {
    throw new TypeError("createFilePolicy: list at least one file type.");
  }
  const unique = [...new Set<unknown>(allowed)];
  for (const id of unique) {
    if (!isFileTypeId(id)) {
      throw new TypeError(`createFilePolicy: unknown file type "${String(id)}".`);
    }
  }
  const ids = unique as FileTypeId[];

  const maxBytes = options.maxBytes ?? MAX_FILE_BYTES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > MAX_FILE_BYTES) {
    throw new RangeError(
      `createFilePolicy: maxBytes must be a whole number from 1 to ${MAX_FILE_BYTES}.`,
    );
  }

  return Object.freeze({
    allowed: Object.freeze(ids),
    extensions: Object.freeze(ids.flatMap((id) => getFileType(id).extensions)),
    maxBytes,
  });
}
