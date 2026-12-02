import { describe, expect, it } from "vitest";
import {
  createFilePolicy,
  detectFileType,
  FILE_TYPES,
  validateFile,
  type FileTypeId,
} from "../index";
import {
  avi, bytes, exe, file, ftyp, heic, jpg, mov, mp3, mp4, pdf, png, pptx,
  PPTX_ENTRIES, randomBytes, riff, txt, u32be, wav, webp, zeros, zip,
} from "./fixtures";

const everything = createFilePolicy(FILE_TYPES.map((t) => t.id));
const check = (data: Uint8Array, name: string) => validateFile(file(data, name), everything);

const VALID: [FileTypeId, string, () => Uint8Array][] = [
  ["webp", "webp", webp],
  ["jpg", "jpg", jpg],
  ["jpg", "jpeg", jpg],
  ["png", "png", png],
  ["heic", "heic", heic],
  ["pdf", "pdf", () => pdf()],
  ["pptx", "pptx", () => pptx()],
  ["mp4", "mp4", mp4],
  ["mov", "mov", mov],
  ["avi", "avi", avi],
  ["mp3", "mp3", mp3],
  ["wav", "wav", () => wav()],
  ["txt", "txt", txt],
];

describe("valid minimal header for every allowed type", () => {
  it.each(VALID)("%s (.%s)", async (type, ext, make) => {
    const data = make();
    const result = await check(data, `sample.${ext}`);
    expect(result).toMatchObject({ ok: true, type, extension: ext, size: data.length });
  });

  it("covers every registry entry", () => {
    expect(new Set(VALID.map(([t]) => t))).toEqual(new Set(FILE_TYPES.map((t) => t.id)));
  });

  it("returns category and canonical MIME type", async () => {
    expect(await check(png(), "a.png")).toMatchObject({ category: "image", mime: "image/png" });
    expect(await check(mp3(), "a.mp3")).toMatchObject({ category: "audio", mime: "audio/mpeg" });
  });

  it("accepts uppercase extensions", async () => {
    expect(await check(png(), "PHOTO.PNG")).toMatchObject({ ok: true, extension: "png" });
  });
});

describe("wrong extension -> EXTENSION_MISMATCH", () => {
  // Pair each type with the extension of a *different* type.
  const cases = VALID.filter(([, ext]) => ext !== "jpeg").map(([type, , make], i, all) => {
    const other = all.slice(i + 1).concat(all).find(([t]) => t !== type)!;
    return [type, other[1], make] as const;
  });

  it.each(cases)("%s named .%s", async (_type, wrongExt, make) => {
    expect(await check(make(), `file.${wrongExt}`)).toMatchObject({
      ok: false,
      code: "EXTENSION_MISMATCH",
    });
  });

  it("PNG named photo.jpg", async () => {
    const r = await check(png(), "photo.jpg");
    expect(r).toEqual({
      ok: false,
      code: "EXTENSION_MISMATCH",
      message: "This file's name says JPEG, but its contents are PNG.",
    });
  });
});

describe("executables are rejected", () => {
  it.each(["png", "pdf", "mp4"])("MZ header named .%s", async (ext) => {
    expect(await check(exe(), `setup.${ext}`)).toMatchObject({ ok: false, code: "UNSUPPORTED_TYPE" });
  });

  it("does not identify an executable by contents", async () => {
    expect(await detectFileType(file(exe(), "x"))).toMatchObject({ ok: false, code: "UNSUPPORTED_TYPE" });
  });
});

describe("RIFF sub-types", () => {
  it("WAV named .avi", async () => {
    expect(await check(wav(), "clip.avi")).toMatchObject({ code: "EXTENSION_MISMATCH" });
  });
  it("AVI named .wav", async () => {
    expect(await check(avi(), "song.wav")).toMatchObject({ code: "EXTENSION_MISMATCH" });
  });
  it("WEBP named .wav", async () => {
    expect(await check(webp(), "song.wav")).toMatchObject({ code: "EXTENSION_MISMATCH" });
  });
  it("unknown RIFF form (MIDI) is unsupported", async () => {
    expect(await check(riff("RMID", zeros(32)), "song.wav")).toMatchObject({ code: "UNSUPPORTED_TYPE" });
  });
  it("WAV with JUNK and LIST chunks before fmt", async () => {
    const junk = bytes("JUNK", [28, 0, 0, 0], zeros(28), "LIST", [4, 0, 0, 0], "INFO");
    expect(await check(wav(junk), "a.wav")).toMatchObject({ ok: true, type: "wav" });
  });
  it("WEBP with an unknown first chunk is corrupt", async () => {
    expect(await check(riff("WEBP", bytes("ABCD", zeros(12))), "a.webp")).toMatchObject({
      code: "CORRUPT_OR_TRUNCATED",
    });
  });
  it("AVI without LIST/hdrl is corrupt", async () => {
    expect(await check(riff("AVI ", zeros(32)), "a.avi")).toMatchObject({ code: "CORRUPT_OR_TRUNCATED" });
  });
});

describe("ISO Base Media: MP4 / MOV / HEIC", () => {
  it.each(["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "dash", "M4V "])(
    "MP4 major brand %j",
    async (brand) => {
      expect(await check(ftyp(brand, ["isom"]), "v.mp4")).toMatchObject({ ok: true, type: "mp4" });
    },
  );

  it.each([
    ["M4A ", ["M4A ", "mp42", "isom"]],
    ["M4B ", ["M4B ", "mp42", "isom"]],
    ["crx ", ["crx ", "isom"]],
    ["3gp4", ["3gp4", "isom"]],
  ])("rejects disallowed major brand %j even with MP4 compatible brands", async (major, compat) => {
    expect(await check(ftyp(major, compat), "a.mp4")).toMatchObject({ code: "UNSUPPORTED_TYPE" });
  });

  it("M4A named .mp4 is rejected", async () => {
    expect(await check(ftyp("M4A ", ["M4A ", "mp42", "isom"]), "song.mp4")).toMatchObject({ ok: false });
  });

  it("MOV with qt brand", async () => {
    expect(await check(mov(), "a.mov")).toMatchObject({ ok: true, type: "mov" });
  });

  it("legacy MOV starting with wide + mdat", async () => {
    const data = bytes(u32be(8), "wide", u32be(16), "mdat", zeros(8));
    expect(await check(data, "old.mov")).toMatchObject({ ok: true, type: "mov" });
  });

  it("legacy MOV starting with moov", async () => {
    const data = bytes(u32be(24), "moov", zeros(16), u32be(16), "mdat", zeros(8));
    expect(await check(data, "old.mov")).toMatchObject({ ok: true, type: "mov" });
  });

  it("a lone free atom is not a MOV", async () => {
    expect(await check(bytes(u32be(16), "free", zeros(8)), "a.mov")).toMatchObject({ ok: false });
  });

  describe("HEIC brand rules", () => {
    const ok = (data: Uint8Array) => check(data, "img.heic");
    it("major heic -> accepted", async () => {
      expect(await ok(ftyp("heic", ["mif1", "heic"]))).toMatchObject({ ok: true, type: "heic" });
    });
    it.each(["heix", "hevc", "hevx", "heim", "heis"])("major %s -> accepted", async (b) => {
      expect(await ok(ftyp(b, ["mif1"]))).toMatchObject({ ok: true, type: "heic" });
    });
    it("major heic with avif compatible -> accepted", async () => {
      expect(await ok(ftyp("heic", ["mif1", "heic", "avif"]))).toMatchObject({ ok: true, type: "heic" });
    });
    it("major mif1 with heic only -> accepted", async () => {
      expect(await ok(ftyp("mif1", ["mif1", "heic"]))).toMatchObject({ ok: true, type: "heic" });
    });
    it("major msf1 with hevc -> accepted", async () => {
      expect(await ok(ftyp("msf1", ["msf1", "hevc"]))).toMatchObject({ ok: true, type: "heic" });
    });
    it("major mif1 with heic + avif -> rejected", async () => {
      expect(await ok(ftyp("mif1", ["mif1", "heic", "avif"]))).toMatchObject({ code: "UNSUPPORTED_TYPE" });
    });
    it("major mif1 with avif only (AVIF) -> rejected", async () => {
      expect(await ok(ftyp("mif1", ["mif1", "avif"]))).toMatchObject({ code: "UNSUPPORTED_TYPE" });
    });
    it("plain mif1 -> rejected", async () => {
      expect(await ok(ftyp("mif1", ["mif1", "miaf"]))).toMatchObject({ code: "UNSUPPORTED_TYPE" });
    });
    it.each(["avif", "avis"])("major %s -> rejected", async (b) => {
      expect(await ok(ftyp(b, ["avif", "mif1", "miaf"]))).toMatchObject({ code: "UNSUPPORTED_TYPE" });
    });
  });

  describe("ftyp box validation", () => {
    it("size smaller than 16 -> rejected", async () => {
      expect(await check(ftyp("isom", ["isom"], { size: 12 }), "a.mp4")).toMatchObject({
        code: "CORRUPT_OR_TRUNCATED",
      });
    });
    it("size larger than the file -> rejected", async () => {
      expect(await check(ftyp("isom", ["isom"], { size: 400 }), "a.mp4")).toMatchObject({
        code: "CORRUPT_OR_TRUNCATED",
      });
    });
    it("size over 512 -> rejected", async () => {
      const brands = Array.from({ length: 130 }, () => "isom"); // 16 + 520 = 536
      expect(await check(ftyp("isom", brands), "a.mp4")).toMatchObject({ code: "CORRUPT_OR_TRUNCATED" });
    });
    it("compatible-brands length not a multiple of 4 -> rejected", async () => {
      expect(await check(ftyp("isom", ["isom"], { size: 22 }), "a.mp4")).toMatchObject({
        code: "CORRUPT_OR_TRUNCATED",
      });
    });
  });
});

describe("PPTX", () => {
  const asPptx = (data: Uint8Array) => check(data, "deck.pptx");

  it("a valid PPTX -> accepted", async () => {
    expect(await asPptx(pptx())).toMatchObject({ ok: true, type: "pptx" });
  });

  it("matches part names case-insensitively", async () => {
    expect(await asPptx(zip(["[CONTENT_TYPES].XML", "PPT/Presentation.xml"]))).toMatchObject({ ok: true });
  });

  it.each([
    ["plain ZIP", ["readme.txt", "photo.jpg"]],
    ["DOCX-like ZIP", ["[Content_Types].xml", "_rels/.rels", "word/document.xml"]],
    ["XLSX-like ZIP", ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml"]],
    ["JAR-like ZIP", ["META-INF/MANIFEST.MF", "com/example/Main.class"]],
    ["APK-like ZIP", ["AndroidManifest.xml", "classes.dex"]],
    ["presentation.xml without [Content_Types].xml", ["ppt/presentation.xml"]],
  ])("%s named .pptx -> rejected", async (_label, names) => {
    expect(await asPptx(zip(names))).toMatchObject({ ok: false, code: "UNSUPPORTED_TYPE" });
  });

  describe("macro-enabled presentations", () => {
    const macro = { ok: false, code: "UNSUPPORTED_TYPE", message: "Macro-enabled presentations aren't supported." };
    it("ppt/vbaProject.bin -> rejected", async () => {
      expect(await asPptx(pptx(["ppt/vbaProject.bin"]))).toEqual(macro);
    });
    it("PPT/VBAPROJECT.BIN uppercase -> rejected", async () => {
      expect(await asPptx(pptx(["PPT/VBAPROJECT.BIN"]))).toEqual(macro);
    });
    it("vbaProject.bin at a non-standard path -> rejected", async () => {
      expect(await asPptx(pptx(["custom/deep/vbaProject.bin"]))).toEqual(macro);
    });
    it("backslash-separated path -> rejected", async () => {
      expect(await asPptx(pptx(["ppt\\vbaProject.bin"]))).toEqual(macro);
    });
    it("an entry under ppt/activeX/ -> rejected", async () => {
      expect(await asPptx(pptx(["ppt/activeX/activeX1.xml"]))).toEqual(macro);
    });
    it("embedded Excel worksheet -> accepted", async () => {
      expect(await asPptx(pptx(["ppt/embeddings/Microsoft_Excel_Worksheet.xlsx"]))).toMatchObject({
        ok: true,
        type: "pptx",
      });
    });
  });

  describe("ZIP structure checks", () => {
    const zipFormat = { ok: false, code: "UNSUPPORTED_TYPE", message: "This presentation uses an unsupported ZIP format." };
    const build = async (opts: Parameters<typeof zip>[1]) => zip(PPTX_ENTRIES, opts);

    it("ZIP64 locator present -> rejected", async () => {
      expect(await asPptx(await build({ zip64Locator: true }))).toEqual(zipFormat);
    });
    it("EOCD with 0xFFFFFFFF offset -> rejected", async () => {
      expect(await asPptx(await build({ eocd: { cdOffset: 0xffffffff } }))).toEqual(zipFormat);
    });
    it("EOCD with 0xFFFF entry count -> rejected", async () => {
      expect(await asPptx(await build({ eocd: { entries: 0xffff, diskEntries: 0xffff } }))).toEqual(zipFormat);
    });
    it("central directory pointing past EOF -> rejected", async () => {
      expect(await asPptx(await build({ eocd: { cdOffset: 1_000_000 } }))).toMatchObject({
        ok: false,
        code: "CORRUPT_OR_TRUNCATED",
      });
    });
    it("entry count over the cap -> rejected", async () => {
      expect(await asPptx(await build({ eocd: { entries: 10_001, diskEntries: 10_001 } }))).toMatchObject({
        ok: false,
        code: "UNSUPPORTED_TYPE",
      });
    });
    it("split-archive disk number != 0 -> rejected", async () => {
      expect(await asPptx(await build({ eocd: { disk: 1 } }))).toEqual(zipFormat);
    });
    it("a normal small PPTX with an archive comment -> accepted", async () => {
      expect(await asPptx(await build({ comment: "made by a test" }))).toMatchObject({ ok: true });
    });
    it("fake EOCD hidden in the comment is ignored", async () => {
      // The comment contains an EOCD signature whose comment length does not
      // reach EOF; the real record must still be found.
      const fake = "PK\x05\x06" + "\0".repeat(16) + "\x05\0";
      expect(await asPptx(await build({ comment: fake }))).toMatchObject({ ok: true });
    });
    it("no EOCD at all -> corrupt", async () => {
      const data = pptx();
      expect(await asPptx(data.subarray(0, data.length - 22))).toMatchObject({ code: "CORRUPT_OR_TRUNCATED" });
    });
  });
});

describe("random bytes never pass as MP3", () => {
  it.each(Array.from({ length: 25 }, (_, i) => i + 1))("seed %i", async (seed) => {
    const data = randomBytes(16 * 1024, seed);
    expect(await check(data, "song.mp3")).toMatchObject({ ok: false });
  });

  it("a single valid frame header followed by random bytes", async () => {
    const data = bytes([0xff, 0xfb, 0x90, 0x00], randomBytes(4096, 99));
    expect(await check(data, "song.mp3")).toMatchObject({ ok: false });
  });
});

describe("generic rejections", () => {
  it("empty file", async () => {
    expect(await check(new Uint8Array(0), "a.png")).toEqual({
      ok: false,
      code: "EMPTY_FILE",
      message: "This file is empty.",
    });
  });

  it.each([
    ["PNG signature cut short", png().subarray(0, 6), "a.png"],
    ["PNG without full IHDR", png().subarray(0, 20), "a.png"],
    ["JPEG 2 bytes", bytes([0xff, 0xd8]), "a.jpg"],
    ["RIFF only", bytes("RIFF", [0, 0]), "a.wav"],
    ["PDF prefix", bytes("%PD"), "a.pdf"],
    ["ZIP local header only", bytes([0x50, 0x4b, 3, 4], zeros(10)), "a.pptx"],
    ["ftyp cut short", bytes(u32be(24), "ft"), "a.mp4"],
    ["ID3 prefix", bytes("ID"), "a.mp3"],
  ])("truncated header: %s -> CORRUPT_OR_TRUNCATED", async (_label, data, name) => {
    expect(await check(data, name)).toMatchObject({ ok: false, code: "CORRUPT_OR_TRUNCATED" });
  });

  it("never throws when the Blob fails to read", async () => {
    const broken = {
      name: "a.png",
      size: 100,
      slice() {
        throw new Error("disk on fire");
      },
    } as unknown as File;
    expect(await validateFile(broken, everything)).toMatchObject({ ok: false, code: "CORRUPT_OR_TRUNCATED" });
    expect(await detectFileType(broken)).toMatchObject({ ok: false, code: "CORRUPT_OR_TRUNCATED" });
  });

  it("never throws when arrayBuffer rejects", async () => {
    const broken = {
      name: "a.png",
      size: 100,
      slice: () => ({ arrayBuffer: () => Promise.reject(new Error("nope")) }),
    } as unknown as File;
    expect(await validateFile(broken, everything)).toMatchObject({ ok: false, code: "CORRUPT_OR_TRUNCATED" });
  });
});
