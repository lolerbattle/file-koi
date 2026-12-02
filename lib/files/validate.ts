import { detectFileType } from "./detect";
import { checkFilename } from "./filename";
import { fileTypeForExtension, getFileType } from "./fileTypes";
import { MAX_FILE_BYTES, type FilePolicy } from "./policy";
import { fail, messages, type ValidationResult } from "./results";

/**
 * Full check of one file against a page's policy. Order:
 *   1. filename                       -> INVALID_FILENAME
 *   2. extension in master allowlist  -> UNSUPPORTED_TYPE   (no read)
 *   3. extension in this policy       -> NOT_ALLOWED_HERE   (no read)
 *   4. size                           -> EMPTY_FILE / TOO_LARGE
 *   5. content detection              -> UNSUPPORTED_TYPE / CORRUPT_OR_TRUNCATED
 *   6. detected type == extension     -> EXTENSION_MISMATCH
 * Never throws.
 */
export async function validateFile(
  file: Blob & { name: string },
  policy: FilePolicy,
): Promise<ValidationResult> {
  try {
    const name = checkFilename(file.name);
    if (!name.ok) {
      const message =
        name.issue === "hiddenCharacters"
          ? messages.hiddenCharacters
          : name.issue === "missingExtension"
            ? messages.missingExtension
            : messages.invalidFilename;
      return fail("INVALID_FILENAME", message);
    }

    const claimed = fileTypeForExtension(name.extension);
    if (!claimed) return fail("UNSUPPORTED_TYPE", messages.unsupported);
    if (!policy.allowed.includes(claimed.id)) {
      return fail("NOT_ALLOWED_HERE", messages.notAllowedHere(claimed.label));
    }

    // Defence in depth: never exceed the global ceiling, even if a policy
    // object was built by hand instead of with createFilePolicy.
    const maxBytes = Math.min(policy.maxBytes, MAX_FILE_BYTES);
    const size = file.size;
    if (!Number.isSafeInteger(size) || size < 0) {
      return fail("CORRUPT_OR_TRUNCATED", messages.corrupt);
    }
    if (size === 0) return fail("EMPTY_FILE", messages.emptyFile);
    if (!(size <= maxBytes)) return fail("TOO_LARGE", messages.tooLarge(maxBytes));

    const detected = await detectFileType(file);
    if (!detected.ok) return detected;

    if (detected.type !== claimed.id) {
      return fail(
        "EXTENSION_MISMATCH",
        messages.mismatch(claimed.label, getFileType(detected.type).label),
      );
    }

    return {
      ok: true,
      type: detected.type,
      category: detected.category,
      mime: detected.mime,
      extension: name.extension,
      size,
    };
  } catch {
    return fail("CORRUPT_OR_TRUNCATED", messages.corrupt);
  }
}
