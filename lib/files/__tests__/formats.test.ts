/** MP3 (ID3 handling) and PDF (header version / %%EOF) edge cases. */
import { describe, expect, it } from "vitest";
import { createFilePolicy, validateFile } from "../index";
import {
  bytes, file, filled, id3, mp3Frame, mp3Frames, pdf, randomBytes, zeros,
} from "./fixtures";

const policy = createFilePolicy(["mp3", "pdf"]);
const check = (data: Uint8Array, name: string) => validateFile(file(data, name), policy);

describe("MP3", () => {
  const asMp3 = (data: Uint8Array) => check(data, "song.mp3");

  it("frames without any ID3 tag -> accepted", async () => {
    expect(await asMp3(mp3Frames())).toMatchObject({ ok: true, type: "mp3" });
  });

  it("ID3 header followed by random bytes -> rejected", async () => {
    expect(await asMp3(bytes(id3(), randomBytes(16 * 1024, 7)))).toMatchObject({ ok: false });
  });

  it("ID3 + padding + valid frames -> accepted", async () => {
    expect(await asMp3(bytes(id3(), zeros(300), mp3Frames()))).toMatchObject({ ok: true, type: "mp3" });
  });

  it("ID3 with an invalid syncsafe size -> rejected", async () => {
    const tag = id3(64, { sizeBytes: [0, 0, 0x80, 0x00] });
    expect(await asMp3(bytes(tag, mp3Frames()))).toMatchObject({ ok: false, code: "CORRUPT_OR_TRUNCATED" });
  });

  it("tag size larger than the file -> rejected", async () => {
    const tag = id3(64, { sizeBytes: [0, 0x10, 0, 0] }); // claims 256 KB
    expect(await asMp3(bytes(tag, mp3Frames()))).toMatchObject({ ok: false, code: "CORRUPT_OR_TRUNCATED" });
  });

  it.each([1, 5, 0xff])("unsupported ID3 version byte %i -> rejected", async (major) => {
    expect(await asMp3(bytes(id3(64, { major }), mp3Frames()))).toMatchObject({ ok: false });
  });

  it("ID3v2.4 with footer -> accepted", async () => {
    expect(await asMp3(bytes(id3(64, { major: 4, footer: true }), mp3Frames()))).toMatchObject({ ok: true });
  });

  it("three stacked ID3 tags -> accepted", async () => {
    expect(await asMp3(bytes(id3(), id3(), id3(), mp3Frames()))).toMatchObject({ ok: true });
  });

  it("large tag (cover art) pushing audio past the first 4 KB -> accepted", async () => {
    expect(await asMp3(bytes(id3(20_000), mp3Frames()))).toMatchObject({ ok: true });
  });

  it("frames beyond the 8 KB scan window -> rejected", async () => {
    expect(await asMp3(bytes(id3(), zeros(9000), mp3Frames()))).toMatchObject({ ok: false });
  });

  it("ID3 tag only, no audio -> rejected", async () => {
    expect(await asMp3(id3())).toMatchObject({ ok: false, code: "CORRUPT_OR_TRUNCATED" });
  });

  it("one frame then garbage -> rejected", async () => {
    expect(await asMp3(bytes(mp3Frame(), filled(500, 0x41)))).toMatchObject({ ok: false });
  });
});

describe("PDF", () => {
  const asPdf = (data: Uint8Array) => check(data, "doc.pdf");

  it("valid PDF ending in %%EOF\\n -> accepted", async () => {
    expect(await asPdf(pdf())).toMatchObject({ ok: true, type: "pdf" });
  });

  it("%%EOF followed by 500 bytes of junk -> accepted", async () => {
    expect(await asPdf(pdf({ ending: bytes("%%EOF\n", filled(500, 0x78)) }))).toMatchObject({ ok: true });
  });

  it("%%EOF only 2 KB from the end -> rejected", async () => {
    expect(await asPdf(pdf({ ending: bytes("%%EOF\n", filled(2048, 0x78)) }))).toMatchObject({
      ok: false,
      code: "CORRUPT_OR_TRUNCATED",
    });
  });

  it("truncated PDF with no %%EOF -> CORRUPT_OR_TRUNCATED", async () => {
    expect(await asPdf(pdf({ ending: "" }))).toMatchObject({ ok: false, code: "CORRUPT_OR_TRUNCATED" });
  });

  it("multiple %%EOF markers (incremental save) -> accepted", async () => {
    const ending = bytes("%%EOF\n", "2 0 obj << >> endobj\nxref\ntrailer << >>\n", "%%EOF\n");
    expect(await asPdf(pdf({ ending }))).toMatchObject({ ok: true });
  });

  it.each(["1.0", "1.4", "1.7", "2.0"])("header version %s -> accepted", async (version) => {
    expect(await asPdf(pdf({ version }))).toMatchObject({ ok: true });
  });

  it.each(["9.9", "1.8", "2.1", "1.10", "3.0"])("invalid header version %s -> rejected", async (version) => {
    expect(await asPdf(pdf({ version }))).toMatchObject({ ok: false, code: "UNSUPPORTED_TYPE" });
  });

  it("%PDF- not at offset 0 -> rejected", async () => {
    expect(await asPdf(bytes(" ", pdf()))).toMatchObject({ ok: false, code: "UNSUPPORTED_TYPE" });
  });
});
