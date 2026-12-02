export type FilenameIssue =
  | "empty"
  | "tooLong"
  | "hiddenCharacters"
  | "pathSeparator"
  | "trailingSpaceOrDot"
  | "missingExtension";

export type FilenameCheck =
  | { readonly ok: true; readonly extension: string }
  | { readonly ok: false; readonly issue: FilenameIssue };

export const MAX_FILENAME_LENGTH = 255;

/**
 * Characters that are invisible or reorder text, which can disguise a
 * name (e.g. U+202E makes "photo‮gnp.exe" display as "photoexe.png").
 */
function isForbiddenChar(code: number): boolean {
  return (
    code <= 0x1f || // C0 controls, including the null byte
    (code >= 0x7f && code <= 0x9f) || // DEL and C1 controls
    code === 0x061c || // Arabic letter mark
    (code >= 0x200b && code <= 0x200f) || // zero-width chars, LRM, RLM
    (code >= 0x202a && code <= 0x202e) || // bidi embeddings / overrides
    code === 0x2060 || // word joiner
    (code >= 0x2066 && code <= 0x2069) || // bidi isolates
    code === 0xfeff // zero-width no-break space / BOM
  );
}

/**
 * A version of a (possibly hostile) filename that is safe to show as
 * plain text: hidden / direction-changing characters become "�" so a
 * name can't visually disguise itself in an error message.
 * Still render it as text, never as HTML.
 */
export function filenameForDisplay(name: unknown, maxLength = 80): string {
  const raw = typeof name === "string" ? name : "";
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    out += isForbiddenChar(raw.charCodeAt(i)) ? "�" : raw[i];
  }
  if (out.length === 0) return "(unnamed file)";
  return out.length > maxLength ? `${out.slice(0, maxLength - 1)}…` : out;
}

/**
 * Validates a filename and returns its LAST extension, lowercased.
 * "photo.png.exe" -> "exe".
 */
export function checkFilename(name: unknown): FilenameCheck {
  if (typeof name !== "string" || name.length === 0) {
    return { ok: false, issue: "empty" };
  }
  if (name.length > MAX_FILENAME_LENGTH) return { ok: false, issue: "tooLong" };
  for (let i = 0; i < name.length; i++) {
    if (isForbiddenChar(name.charCodeAt(i))) {
      return { ok: false, issue: "hiddenCharacters" };
    }
  }
  if (name.includes("/") || name.includes("\\")) {
    return { ok: false, issue: "pathSeparator" };
  }
  if (/[\s.]$/.test(name)) return { ok: false, issue: "trailingSpaceOrDot" };

  const dot = name.lastIndexOf(".");
  // dot === 0 means no base name (".png"); -1 means no extension.
  if (dot <= 0) return { ok: false, issue: "missingExtension" };
  return { ok: true, extension: name.slice(dot + 1).toLowerCase() };
}
