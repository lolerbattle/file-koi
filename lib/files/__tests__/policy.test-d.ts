/**
 * Compile-time checks, run by Vitest's typecheck mode (`npm test`).
 * These are never executed; the TypeScript compiler verifies them.
 */
import { expectTypeOf, test } from "vitest";
import { createFilePolicy, type FileTypeId } from "../index";

test("createFilePolicy only accepts ids from the registry", () => {
  // @ts-expect-error -- "exe" is not in the registry, so this must not compile.
  createFilePolicy(["exe"]);

  // @ts-expect-error -- one bad id in an otherwise valid list still fails.
  createFilePolicy(["png", "gif"]);

  createFilePolicy(["webp", "jpg", "png", "heic"]);

  expectTypeOf<"exe">().not.toExtend<FileTypeId>();
  expectTypeOf<FileTypeId>().toEqualTypeOf<
    "webp" | "jpg" | "png" | "heic" | "pdf" | "pptx" | "mp4" | "mov" | "avi" | "mp3" | "wav" | "txt"
  >();

  // @ts-expect-error -- Markdown is deliberately not on the allowlist.
  createFilePolicy(["md"]);
});
