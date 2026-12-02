/**
 * Merging PDFs. Framework-free TypeScript (no React / Next.js / DOM-only
 * APIs), so it is easy to test and runs entirely in the user's browser.
 * Functions never throw: they return
 * discriminated-union results with short, user-facing messages that never
 * contain the filename (the caller adds a display-safe name itself).
 *
 * Known limitation: page content, links and annotations are kept, but
 * document-level structure (bookmarks / outline, fillable form fields)
 * may not survive the merge.
 */
import { PDFDocument } from "pdf-lib";
import { safeFileName } from "../file-name";

const MB = 1024 * 1024;
export const MAX_MERGE_FILES = 50;
/** Combined input size. Merging holds every file in memory at once. */
export const MAX_MERGE_BYTES = 400 * MB;

export type PdfErrorCode =
  | "NO_FILES"
  | "TOO_MANY_FILES"
  | "TOO_LARGE"
  | "ENCRYPTED"
  | "NO_PAGES"
  | "UNREADABLE"
  | "MERGE_FAILED";

export interface PdfFailure {
  readonly ok: false;
  readonly code: PdfErrorCode;
  readonly message: string;
  /** Which input caused it, when it was one specific file. */
  readonly index?: number;
}

export type InspectResult = { readonly ok: true; readonly pageCount: number } | PdfFailure;
export type MergeResult =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly pageCount: number }
  | PdfFailure;

export interface MergeOptions {
  maxFiles?: number;
  maxBytes?: number;
}

export const pdfMessages = {
  noFiles: "Add at least two PDFs to combine.",
  tooManyFiles: (max: number) => `You can combine up to ${max} files at once.`,
  tooLarge: (maxBytes: number) =>
    `These files add up to more than ${Math.round(maxBytes / MB)} MB. Remove some and try again.`,
  encrypted: "This PDF is password-protected, so it can't be combined.",
  noPages: "This PDF has no pages.",
  unreadable: "This PDF couldn't be read. It may be damaged.",
  mergeFailed: "Something went wrong while combining. Please try again.",
} as const;

function fail(code: PdfErrorCode, message: string, index?: number): PdfFailure {
  return index === undefined ? { ok: false, code, message } : { ok: false, code, message, index };
}

/** Opens one PDF, mapping every failure to a clean result. */
async function open(bytes: Uint8Array, index?: number): Promise<PDFDocument | PdfFailure> {
  try {
    // Load with ignoreEncryption and check the flag ourselves: pdf-lib's
    // EncryptedPDFError can't be detected with instanceof (its ES5 build
    // breaks the Error subclass chain). Encrypted files are then refused.
    const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
    if (doc.isEncrypted) return fail("ENCRYPTED", pdfMessages.encrypted, index);
    if (doc.getPageCount() === 0) return fail("NO_PAGES", pdfMessages.noPages, index);
    return doc;
  } catch {
    return fail("UNREADABLE", pdfMessages.unreadable, index);
  }
}

/** Reads one PDF's page count (also catches password-protected / damaged files early). */
export async function inspectPdf(bytes: Uint8Array): Promise<InspectResult> {
  const doc = await open(bytes);
  return doc instanceof PDFDocument ? { ok: true, pageCount: doc.getPageCount() } : doc;
}

/** Merges PDFs in the given order into one new document. */
export async function mergePdfs(
  inputs: readonly Uint8Array[],
  options: MergeOptions = {},
): Promise<MergeResult> {
  const maxFiles = options.maxFiles ?? MAX_MERGE_FILES;
  const maxBytes = options.maxBytes ?? MAX_MERGE_BYTES;
  try {
    if (inputs.length < 2) return fail("NO_FILES", pdfMessages.noFiles);
    if (inputs.length > maxFiles) return fail("TOO_MANY_FILES", pdfMessages.tooManyFiles(maxFiles));
    const total = inputs.reduce((n, b) => n + b.byteLength, 0);
    if (total > maxBytes) return fail("TOO_LARGE", pdfMessages.tooLarge(maxBytes));

    const out = await PDFDocument.create();
    for (let i = 0; i < inputs.length; i++) {
      const src = await open(inputs[i], i);
      if (!(src instanceof PDFDocument)) return src;
      const pages = await out.copyPages(src, src.getPageIndices());
      for (const page of pages) out.addPage(page);
    }

    out.setProducer("FileMaster");
    out.setCreator("FileMaster");
    const bytes = await out.save();
    return { ok: true, bytes, pageCount: out.getPageCount() };
  } catch {
    return fail("MERGE_FAILED", pdfMessages.mergeFailed);
  }
}

/** A safe output filename ending in ".pdf" (see lib/file-name.ts). Falls back to "combined.pdf". */
export function safeOutputName(input: string, fallback = "combined.pdf"): string {
  return safeFileName(input, "pdf", fallback);
}
