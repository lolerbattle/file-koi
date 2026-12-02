import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { inspectPdf, mergePdfs, safeOutputName } from "../merge";

/** Builds a real PDF whose pages all have the given width (to check order). */
async function makePdf(pages: number, width: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([width, 800]);
  return doc.save();
}

/** A PDF whose trailer declares encryption, as password-protected files do. */
async function makeEncryptedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.context.trailerInfo.Encrypt = doc.context.register(
    doc.context.obj({ Filter: "Standard", V: 1, R: 2 }),
  );
  return doc.save();
}

async function widths(bytes: Uint8Array): Promise<number[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => p.getWidth());
}

describe("inspectPdf", () => {
  it("returns the page count", async () => {
    expect(await inspectPdf(await makePdf(3, 600))).toEqual({ ok: true, pageCount: 3 });
  });

  it("flags password-protected PDFs", async () => {
    expect(await inspectPdf(await makeEncryptedPdf())).toMatchObject({ ok: false, code: "ENCRYPTED" });
  });

  it("flags unreadable data without throwing", async () => {
    const garbage = new TextEncoder().encode("%PDF-1.7\nthis is not really a pdf\n%%EOF\n");
    const result = await inspectPdf(garbage);
    expect(result.ok).toBe(false);
  });
});

describe("mergePdfs", () => {
  it("merges pages in the given order", async () => {
    const a = await makePdf(2, 500);
    const b = await makePdf(3, 600);
    const c = await makePdf(1, 700);
    const result = await mergePdfs([b, a, c]);
    expect(result).toMatchObject({ ok: true, pageCount: 6 });
    if (result.ok) {
      expect(await widths(result.bytes)).toEqual([600, 600, 600, 500, 500, 700]);
      // updateMetadata: false, or pdf-lib overwrites the producer on load.
      const merged = await PDFDocument.load(result.bytes, { updateMetadata: false });
      expect(merged.getProducer()).toBe("FileMaster");
    }
  });

  it("the output starts with a PDF header", async () => {
    const result = await mergePdfs([await makePdf(1, 500), await makePdf(1, 500)]);
    expect(result.ok && new TextDecoder().decode(result.bytes.subarray(0, 5))).toBe("%PDF-");
  });

  it("needs at least two files", async () => {
    expect(await mergePdfs([])).toMatchObject({ ok: false, code: "NO_FILES" });
    expect(await mergePdfs([await makePdf(1, 500)])).toMatchObject({ ok: false, code: "NO_FILES" });
  });

  it("caps the number of files", async () => {
    const one = await makePdf(1, 500);
    expect(await mergePdfs(Array(51).fill(one))).toMatchObject({ ok: false, code: "TOO_MANY_FILES" });
    expect(await mergePdfs([one, one, one], { maxFiles: 2 })).toMatchObject({ code: "TOO_MANY_FILES" });
  });

  it("caps the combined size", async () => {
    const one = await makePdf(1, 500);
    expect(await mergePdfs([one, one], { maxBytes: one.byteLength })).toMatchObject({
      ok: false,
      code: "TOO_LARGE",
    });
  });

  it("refuses a password-protected file and says which one", async () => {
    const ok = await makePdf(1, 500);
    const result = await mergePdfs([ok, await makeEncryptedPdf(), ok]);
    expect(result).toEqual({
      ok: false,
      code: "ENCRYPTED",
      message: "This PDF is password-protected, so it can't be combined.",
      index: 1,
    });
  });

  it("refuses unreadable data and says which one, without throwing", async () => {
    const ok = await makePdf(1, 500);
    const result = await mergePdfs([ok, new Uint8Array([1, 2, 3, 4])]);
    expect(result).toMatchObject({ ok: false, index: 1 });
  });
});

describe("safeOutputName", () => {
  it.each([
    ["report", "report.pdf"],
    ["report.pdf", "report.pdf"],
    ["Report.PDF", "Report.pdf"],
    ["  spaced out  ", "spaced out.pdf"],
    ["", "combined.pdf"],
    ["...", "combined.pdf"],
    ["a/b\\c:d*e?f", "a-b-c-d-e-f.pdf"],
    ["evil‮fdp.exe", "evilfdp.exe.pdf"],
    ["nul\0byte", "nulbyte.pdf"],
    ["trailing dots...", "trailing dots.pdf"],
  ])("%j -> %j", (input, expected) => {
    expect(safeOutputName(input)).toBe(expected);
  });

  it("limits length", () => {
    expect(safeOutputName("x".repeat(500))).toHaveLength(204);
  });
});
