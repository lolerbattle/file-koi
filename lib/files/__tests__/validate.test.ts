/** Filenames, size limits, policy subsets and the registry itself. */
import { describe, expect, it } from "vitest";
import {
  checkFilename,
  createFilePolicy,
  filenameForDisplay,
  FILE_TYPES,
  MAX_FILE_BYTES,
  validateFile,
  type FileTypeId,
} from "../index";
import { exe, file, fileWithSize, pdf, png } from "./fixtures";

const everything = createFilePolicy(FILE_TYPES.map((t) => t.id));
const imagesOnly = createFilePolicy(["webp", "jpg", "png", "heic"]);

describe("filename checks", () => {
  const named = (name: string, data = png()) => validateFile(file(data, name), everything);

  it("U+202E right-to-left override -> rejected", async () => {
    // Displays as "photoexe.png" but really ends in ".exe" — and vice versa.
    expect(await named("photo‮gnp.png")).toEqual({
      ok: false,
      code: "INVALID_FILENAME",
      message: "This file's name contains hidden characters. Rename it and try again.",
    });
    expect(await named("invoice‮fdp.exe")).toMatchObject({ code: "INVALID_FILENAME" });
  });

  it.each(["‪", "⁦", "‏", "​", "﻿"])("other invisible char %j -> rejected", async (ch) => {
    expect(await named(`photo${ch}.png`)).toMatchObject({ code: "INVALID_FILENAME" });
  });

  it("null byte -> rejected", async () => {
    expect(await named("photo.png\0.exe")).toMatchObject({ code: "INVALID_FILENAME" });
    expect(await named("photo\0.png")).toMatchObject({ code: "INVALID_FILENAME" });
  });

  it("control characters -> rejected", async () => {
    expect(await named("photo\n.png")).toMatchObject({ code: "INVALID_FILENAME" });
    expect(await named("photo\u0085.png")).toMatchObject({ code: "INVALID_FILENAME" });
  });

  it("double extension uses only the LAST one", async () => {
    expect(await named("photo.png.exe", exe())).toMatchObject({ code: "UNSUPPORTED_TYPE" });
    expect(await named("photo.png.exe", png())).toMatchObject({ code: "UNSUPPORTED_TYPE" });
    expect(await named("archive.exe.png", png())).toMatchObject({ ok: true, extension: "png" });
  });

  it("no extension -> rejected", async () => {
    expect(await named("photo")).toEqual({
      ok: false,
      code: "INVALID_FILENAME",
      message: "This file needs a name and an extension, like photo.jpg.",
    });
  });

  it.each([".png", "photo.", "photo.png ", "photo.png.", "dir/photo.png", "dir\\photo.png", ""])(
    "invalid name %j -> rejected",
    async (name) => {
      expect(await named(name)).toMatchObject({ code: "INVALID_FILENAME" });
    },
  );

  it("over 255 characters -> rejected", async () => {
    expect(await named(`${"a".repeat(252)}.png`)).toMatchObject({ code: "INVALID_FILENAME" });
    expect(await named(`${"a".repeat(251)}.png`)).toMatchObject({ ok: true });
  });

  it("filenameForDisplay neutralises hidden characters and long names", () => {
    expect(filenameForDisplay("photo‮gnp.exe")).toBe("photo�gnp.exe");
    expect(filenameForDisplay("a\0b")).toBe("a�b");
    expect(filenameForDisplay("")).toBe("(unnamed file)");
    expect(filenameForDisplay(`${"x".repeat(100)}.png`)).toHaveLength(80);
  });

  it("checkFilename returns the lowercased last extension", () => {
    expect(checkFilename("Report.Final.PDF")).toEqual({ ok: true, extension: "pdf" });
    expect(checkFilename(42)).toEqual({ ok: false, issue: "empty" });
  });

  it("messages never echo the filename", async () => {
    const hostile = "<img src=x onerror=alert(1)>.png";
    const results = await Promise.all([
      named(hostile, exe()),
      named(hostile, pdf()),
      named("<script>.exe"),
      named("<b>bold</b>‮.png"),
    ]);
    for (const r of results) {
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.message).not.toMatch(/[<>]/);
        expect(r.message).not.toContain("img");
        expect(r.message).not.toContain("script");
      }
    }
  });
});

describe("size limits", () => {
  it("over 200 MB -> TOO_LARGE (checked before reading)", async () => {
    const big = fileWithSize(png(), "huge.png", MAX_FILE_BYTES + 1);
    expect(await validateFile(big, everything)).toEqual({
      ok: false,
      code: "TOO_LARGE",
      message: "This file is over the 200 MB limit.",
    });
  });

  it("exactly 200 MB is within the limit", async () => {
    const edge = fileWithSize(png(), "edge.png", MAX_FILE_BYTES);
    expect(await validateFile(edge, everything)).toMatchObject({ ok: true });
  });

  it("respects a smaller per-page limit", async () => {
    const small = createFilePolicy(["png"], { maxBytes: 40 });
    expect(await validateFile(file(png(), "a.png"), small)).toMatchObject({
      code: "TOO_LARGE",
      message: "This file is over the 1 KB limit.",
    });
  });

  it("clamps a hand-built policy to the global ceiling", async () => {
    const forged = { allowed: ["png"] as FileTypeId[], extensions: ["png"], maxBytes: Infinity };
    const big = fileWithSize(png(), "huge.png", MAX_FILE_BYTES + 1);
    expect(await validateFile(big, forged)).toMatchObject({ code: "TOO_LARGE" });
  });
});

describe("policy subsets", () => {
  it("a valid PDF against an image-only policy -> NOT_ALLOWED_HERE", async () => {
    expect(await validateFile(file(pdf(), "doc.pdf"), imagesOnly)).toEqual({
      ok: false,
      code: "NOT_ALLOWED_HERE",
      message: "PDF files can't be used here.",
    });
  });

  it("an allowed type passes", async () => {
    expect(await validateFile(file(png(), "a.png"), imagesOnly)).toMatchObject({ ok: true, type: "png" });
  });

  it("an extension outside the master list -> UNSUPPORTED_TYPE", async () => {
    expect(await validateFile(file(png(), "a.gif"), imagesOnly)).toMatchObject({ code: "UNSUPPORTED_TYPE" });
  });

  it("policy is frozen and lists extensions", () => {
    expect(Object.isFrozen(imagesOnly)).toBe(true);
    expect(Object.isFrozen(imagesOnly.allowed)).toBe(true);
    expect(imagesOnly.extensions).toEqual(["webp", "jpg", "jpeg", "png", "heic"]);
    expect(imagesOnly.maxBytes).toBe(MAX_FILE_BYTES);
  });

  it("rejects bad configuration at runtime", () => {
    expect(() => createFilePolicy(["exe" as FileTypeId])).toThrow(TypeError);
    expect(() => createFilePolicy([])).toThrow(TypeError);
    expect(() => createFilePolicy(["png"], { maxBytes: 0 })).toThrow(RangeError);
    expect(() => createFilePolicy(["png"], { maxBytes: 1.5 })).toThrow(RangeError);
    expect(() => createFilePolicy(["png"], { maxBytes: MAX_FILE_BYTES + 1 })).toThrow(RangeError);
  });

  it("removes duplicate ids", () => {
    expect(createFilePolicy(["png", "png"]).allowed).toEqual(["png"]);
  });
});

describe("registry", () => {
  it("is deeply frozen", () => {
    expect(Object.isFrozen(FILE_TYPES)).toBe(true);
    for (const t of FILE_TYPES) {
      expect(Object.isFrozen(t)).toBe(true);
      expect(Object.isFrozen(t.extensions)).toBe(true);
    }
  });

  it("contains exactly the allowlist", () => {
    expect(FILE_TYPES.map((t) => t.id)).toEqual([
      "webp", "jpg", "png", "heic", "pdf", "pptx", "mp4", "mov", "avi", "mp3", "wav", "txt",
    ]);
  });

  it("maps every extension to exactly one type", () => {
    const all = FILE_TYPES.flatMap((t) => t.extensions);
    expect(new Set(all).size).toBe(all.length);
    for (const ext of all) expect(ext).toBe(ext.toLowerCase());
  });
});
