import type { Rect, Transform } from "./geometry";

export type CropFormat = "original" | "jpeg" | "png" | "webp";

export type CropErrorCode = "not-image" | "broken" | "too-big" | "heic-failed" | "out-of-memory";

export type CropNote =
  | "heic-to-jpeg"
  | "webp-unsupported"
  | "transparency-filled"
  | "info-not-kept";

export type CropRequest =
  | { type: "open"; file: File }
  | {
      type: "render";
      transform: Transform;
      /** Crop box in base pixels (whole numbers). */
      rect: Rect;
      /** Final size; differs from rect.w × rect.h only for a custom size. */
      outWidth: number;
      outHeight: number;
      format: CropFormat;
      stripMetadata: boolean;
    };

export type CropResponse =
  | {
      type: "opened";
      /** A lighter copy for smooth editing (the full picture stays in the worker). */
      preview: ImageBitmap;
      width: number;
      height: number;
      hasAlpha: boolean;
    }
  | { type: "rendered"; blob: Blob; ext: string; width: number; height: number; notes: CropNote[] }
  | { type: "error"; error: CropErrorCode };
