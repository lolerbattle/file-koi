import { createFilePolicy, type FilePolicy } from "@/lib/files";
import * as pdf from "@/lib/pdf/merge";
import * as pptx from "@/lib/pptx/merge";

/** Everything the combine screen needs to know about one file type. */
export interface CombineKind {
  id: "pdf" | "pptx";
  /** Tab label. */
  label: string;
  /** "PDF" / "presentation", used in sentences. */
  singular: string;
  /** "PDFs" / "presentations", used in sentences. */
  plural: string;
  /** What each file is counted in: "page" / "slide". */
  unit: string;
  ext: string;
  mime: string;
  policy: FilePolicy;
  maxFiles: number;
  maxBytes: number;
  messages: {
    needTwo: string;
    unreadable: string;
    mergeFailed: string;
    tooLarge: (maxBytes: number) => string;
  };
  inspect: (bytes: Uint8Array) => Promise<{ ok: true; count: number } | { ok: false; message: string }>;
  merge: (
    inputs: Uint8Array[],
  ) => Promise<
    | { ok: true; bytes: Uint8Array; count: number; warnings: string[] }
    | { ok: false; message: string; index?: number }
  >;
  safeName: (input: string) => string;
}

export const PDF_KIND: CombineKind = {
  id: "pdf",
  label: "PDF",
  singular: "PDF",
  plural: "PDFs",
  unit: "page",
  ext: "pdf",
  mime: "application/pdf",
  policy: createFilePolicy(["pdf"]),
  maxFiles: pdf.MAX_MERGE_FILES,
  maxBytes: pdf.MAX_MERGE_BYTES,
  messages: {
    needTwo: pdf.pdfMessages.noFiles,
    unreadable: pdf.pdfMessages.unreadable,
    mergeFailed: pdf.pdfMessages.mergeFailed,
    tooLarge: pdf.pdfMessages.tooLarge,
  },
  inspect: async (bytes) => {
    const r = await pdf.inspectPdf(bytes);
    return r.ok ? { ok: true, count: r.pageCount } : r;
  },
  merge: async (inputs) => {
    const r = await pdf.mergePdfs(inputs);
    return r.ok ? { ok: true, bytes: r.bytes, count: r.pageCount, warnings: [] } : r;
  },
  safeName: (input) => pdf.safeOutputName(input),
};

export const PPTX_KIND: CombineKind = {
  id: "pptx",
  label: "PowerPoint",
  singular: "presentation",
  plural: "presentations",
  unit: "slide",
  ext: "pptx",
  mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  policy: createFilePolicy(["pptx"]),
  maxFiles: pptx.MAX_MERGE_FILES,
  maxBytes: pptx.MAX_MERGE_BYTES,
  messages: {
    needTwo: pptx.pptxMessages.noFiles,
    unreadable: pptx.pptxMessages.unreadable,
    mergeFailed: pptx.pptxMessages.mergeFailed,
    tooLarge: pptx.pptxMessages.tooLarge,
  },
  inspect: async (bytes) => {
    const r = await pptx.inspectPptx(bytes);
    return r.ok ? { ok: true, count: r.slideCount } : r;
  },
  merge: async (inputs) => {
    const r = await pptx.mergePptx(inputs);
    return r.ok
      ? { ok: true, bytes: r.bytes, count: r.slideCount, warnings: r.warnings.map((w) => pptx.pptxWarningMessages[w]) }
      : r;
  },
  safeName: (input) => pptx.safePptxName(input),
};
