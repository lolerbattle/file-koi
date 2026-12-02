import { readRange } from "./bytes";
import { FILE_TYPES } from "./fileTypes";
import {
  fail,
  messages,
  unsupportedMessages,
  type DetectionResult,
} from "./results";
import type { DetectContext, UnsupportedReason } from "./signatures";

/** How much of the start of a file detection reads up front. */
export const HEAD_BYTES = 4096;

/**
 * Identifies a file from its CONTENTS against the master allowlist.
 * The name and browser MIME type are not used here; `validateFile`
 * compares the result with the extension. Never throws.
 */
export async function detectFileType(
  file: Blob & { name: string },
): Promise<DetectionResult> {
  try {
    const size = file.size;
    if (!Number.isSafeInteger(size) || size < 0) {
      return fail("CORRUPT_OR_TRUNCATED", messages.corrupt);
    }
    if (size === 0) return fail("EMPTY_FILE", messages.emptyFile);

    const head = await readRange(file, 0, Math.min(size, HEAD_BYTES));
    if (!head || head.length === 0) {
      return fail("CORRUPT_OR_TRUNCATED", messages.corrupt);
    }

    const ctx: DetectContext = {
      size,
      head,
      read: (start, end) => readRange(file, start, Math.min(end, size)),
    };

    let sawCorrupt = false;
    let unsupportedReason: UnsupportedReason | undefined;

    // Signature-based types first.
    for (const type of FILE_TYPES) {
      if ("fallback" in type && type.fallback) continue;
      const verdict = await type.detect(ctx);
      if (verdict.kind === "match") {
        return { ok: true, type: type.id, category: type.category, mime: type.mime };
      }
      if (verdict.kind === "corrupt") sawCorrupt = true;
      if (verdict.kind === "unsupported") unsupportedReason ??= verdict.reason;
    }

    if (unsupportedReason) {
      return fail("UNSUPPORTED_TYPE", unsupportedMessages[unsupportedReason]);
    }
    if (sawCorrupt) return fail("CORRUPT_OR_TRUNCATED", messages.corrupt);

    // Nothing recognised the file at all: only now try fallback types
    // (plain text), so a damaged PDF is never accepted as "text".
    for (const type of FILE_TYPES) {
      if (!("fallback" in type && type.fallback)) continue;
      const verdict = await type.detect(ctx);
      if (verdict.kind === "match") {
        return { ok: true, type: type.id, category: type.category, mime: type.mime };
      }
      if (verdict.kind === "corrupt") sawCorrupt = true;
    }

    if (sawCorrupt) return fail("CORRUPT_OR_TRUNCATED", messages.corrupt);
    return fail("UNSUPPORTED_TYPE", messages.unsupported);
  } catch {
    return fail("CORRUPT_OR_TRUNCATED", messages.corrupt);
  }
}
