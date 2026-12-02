/** TXT: identified by elimination (fallback), UTF-8 / ASCII only. */
import { describe, expect, it } from "vitest";
import { createFilePolicy, detectFileType, FILE_TYPES, validateFile } from "../index";
import { bytes, exe, file, filled, pdf, png, pptx, randomBytes, txt, utf8, zeros } from "./fixtures";

const everything = createFilePolicy(FILE_TYPES.map((t) => t.id));
const asTxt = (data: Uint8Array, name = "notes.txt") => validateFile(file(data, name), everything);

describe("TXT accepted", () => {
  it("plain ASCII", async () => {
    expect(await asTxt(utf8("hello world\n"))).toMatchObject({
      ok: true, type: "txt", category: "document", mime: "text/plain",
    });
  });

  it("UTF-8 with accents, emoji, tabs, CRLF and form feed", async () => {
    expect(await asTxt(txt())).toMatchObject({ ok: true, type: "txt" });
  });

  it("UTF-8 with a byte-order mark", async () => {
    expect(await asTxt(bytes([0xef, 0xbb, 0xbf], utf8("with BOM\n")))).toMatchObject({ ok: true });
  });

  it("a single character", async () => {
    expect(await asTxt(utf8("x"))).toMatchObject({ ok: true });
  });

  it("large file: head and tail sampled, multi-byte char cut at the 4 KB boundaries", async () => {
    // 4095 ASCII bytes then a 4-byte emoji straddles the 4096 head boundary;
    // the tail window also starts mid-character.
    // Total 16100 bytes, so the tail window starts at 12004: one byte into an emoji.
    const data = utf8("a".repeat(4095) + "🚀".repeat(3000) + "end!\n");
    expect(await asTxt(data)).toMatchObject({ ok: true, type: "txt" });
  });

  it("text whose contents start like a signature prefix but are long enough to rule it out", async () => {
    expect(await asTxt(utf8("PKG notes: RIFF raid, ID card, %PD paperwork\n"))).toMatchObject({ ok: true });
  });
});

describe("TXT rejected", () => {
  it.each([
    ["null byte", bytes(utf8("hello"), [0x00], utf8("world"))],
    ["bell control char", bytes(utf8("ding"), [0x07])],
    ["vertical tab", bytes(utf8("a"), [0x0b], utf8("b"))],
    ["DEL", bytes(utf8("a"), [0x7f])],
    ["C1 control U+0085", bytes(utf8("a"), [0xc2, 0x85], utf8("b"))],
    ["stray continuation byte", bytes(utf8("a"), [0x80], utf8("b"))],
    ["overlong encoding", bytes(utf8("a"), [0xc0, 0xaf])],
    ["overlong 3-byte", bytes(utf8("a"), [0xe0, 0x80, 0xaf])],
    ["UTF-16 surrogate", bytes(utf8("a"), [0xed, 0xa0, 0x80])],
    ["above U+10FFFF", bytes(utf8("a"), [0xf4, 0x90, 0x80, 0x80])],
    ["invalid lead byte F5", bytes(utf8("a"), [0xf5, 0x80, 0x80, 0x80])],
    ["Latin-1 (not UTF-8)", bytes("caf\xE9 au lait\n")],
    ["character cut off at end of file", bytes(utf8("cut "), [0xf0, 0x9f, 0x9a])],
    ["UTF-16 LE with BOM", bytes([0xff, 0xfe], [0x68, 0, 0x69, 0])],
    ["UTF-16 BE with BOM", bytes([0xfe, 0xff], [0, 0x68, 0, 0x69])],
    ["random binary", randomBytes(4096, 3)],
  ])("%s", async (_label, data) => {
    expect(await asTxt(data)).toMatchObject({ ok: false, code: "UNSUPPORTED_TYPE" });
  });

  it("binary in the last 4 KB of a large file", async () => {
    const data = bytes(utf8("a".repeat(10_000)), zeros(10), utf8("tail\n"));
    expect(await asTxt(data)).toMatchObject({ ok: false });
  });

  it.each([
    ["executable", exe()],
    ["PNG", png()],
    ["ZIP (PPTX)", pptx()],
  ])("%s renamed to .txt", async (_label, data) => {
    expect(await asTxt(data)).toMatchObject({ ok: false });
  });

  it("PDF renamed to .txt -> EXTENSION_MISMATCH", async () => {
    expect(await asTxt(pdf())).toMatchObject({ ok: false, code: "EXTENSION_MISMATCH" });
  });

  it("all-ASCII file that looks like a damaged PDF is not accepted as text", async () => {
    // Recognised (as a truncated PDF), so the text fallback is never tried.
    const fakePdf = utf8("%PDF-1.7\n1 0 obj << >> endobj\n");
    expect(await asTxt(fakePdf)).toMatchObject({ ok: false, code: "CORRUPT_OR_TRUNCATED" });
  });

  it("text named .pdf -> EXTENSION_MISMATCH", async () => {
    expect(await asTxt(utf8("just notes\n"), "notes.pdf")).toMatchObject({ ok: false, code: "EXTENSION_MISMATCH" });
  });

  it("Markdown is not on the allowlist", async () => {
    expect(await asTxt(utf8("# Title\n"), "readme.md")).toMatchObject({ ok: false, code: "UNSUPPORTED_TYPE" });
  });

  it("detectFileType identifies text by contents alone", async () => {
    expect(await detectFileType(file(utf8("plain"), "x"))).toMatchObject({ ok: true, type: "txt" });
    expect(await detectFileType(file(filled(64, 0), "x"))).toMatchObject({ ok: false, code: "UNSUPPORTED_TYPE" });
  });
});
