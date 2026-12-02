import type { FileCategory, FileTypeId } from "./fileTypes";
import type { UnsupportedReason } from "./signatures";

export const ERROR_CODES = [
  "EMPTY_FILE",
  "TOO_LARGE",
  "UNSUPPORTED_TYPE",
  "EXTENSION_MISMATCH",
  "NOT_ALLOWED_HERE",
  "INVALID_FILENAME",
  "CORRUPT_OR_TRUNCATED",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface FileFailure {
  readonly ok: false;
  readonly code: ErrorCode;
  /** Short, user-facing, plain text. Never contains the filename. */
  readonly message: string;
}

export type DetectionResult =
  | {
      readonly ok: true;
      readonly type: FileTypeId;
      readonly category: FileCategory;
      readonly mime: string;
    }
  | FileFailure;

export type ValidationResult =
  | {
      readonly ok: true;
      readonly type: FileTypeId;
      readonly category: FileCategory;
      readonly mime: string;
      /** The file's own extension, lowercased (e.g. "jpeg"). */
      readonly extension: string;
      readonly size: number;
    }
  | FileFailure;

export function fail(code: ErrorCode, message: string): FileFailure {
  return { ok: false, code, message };
}

function formatLimit(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Every user-facing message lives here. Messages only ever interpolate
 * values from the registry or numbers, never anything from the file.
 */
export const messages = {
  emptyFile: "This file is empty.",
  tooLarge: (maxBytes: number) => `This file is over the ${formatLimit(maxBytes)} limit.`,
  unsupported: "This type of file isn't supported.",
  corrupt: "This file looks damaged or incomplete.",
  mismatch: (claimedLabel: string, detectedLabel: string) =>
    `This file's name says ${claimedLabel}, but its contents are ${detectedLabel}.`,
  notAllowedHere: (label: string) => `${label} files can't be used here.`,
  invalidFilename: "This file's name can't be used. Rename it and try again.",
  hiddenCharacters:
    "This file's name contains hidden characters. Rename it and try again.",
  missingExtension: "This file needs a name and an extension, like photo.jpg.",
  macroPresentation: "Macro-enabled presentations aren't supported.",
  zipFormat: "This presentation uses an unsupported ZIP format.",
  zipTooManyEntries: "This presentation has too many parts to check.",
} as const;

export const unsupportedMessages: Record<UnsupportedReason, string> = {
  macroPresentation: messages.macroPresentation,
  zipFormat: messages.zipFormat,
  zipTooManyEntries: messages.zipTooManyEntries,
};
