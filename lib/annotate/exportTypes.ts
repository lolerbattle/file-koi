import type { Label } from "./labels";
import type { Annotation, PageInfo } from "./types";

export type SaveMode = "editable" | "flat";
export type ImageFormat = "png" | "jpeg";

export type WorkerRequest =
  | { type: "open-image"; id: number; file: File }
  | {
      type: "save-pdf";
      id: number;
      file: File;
      mode: SaveMode;
      pages: PageInfo[];
      annotations: Annotation[];
      /** Colour labels: their colours, and their names as each comment's subject (Acrobat shows it). */
      labels: Label[];
    }
  | {
      type: "save-image";
      id: number;
      file: File;
      format: ImageFormat;
      page: PageInfo;
      annotations: Annotation[];
      labels: Label[];
    };

export type WorkerFailure =
  /** pdf-lib can't edit this PDF (it has protection settings). */
  | "protected"
  | "broken"
  | "too-big"
  | "heic-failed"
  | "out-of-memory";

export type WorkerResponse =
  | { type: "opened"; id: number; preview: ImageBitmap; width: number; height: number }
  | { type: "saved"; id: number; blob: Blob; notes: SaveNote[] }
  | { type: "error"; id: number; reason: WorkerFailure };

/** Things worth telling the person about a save. */
export type SaveNote =
  /** Some typed characters aren't in the standard PDF font and were swapped for "?" on the page. */
  | "unsupported-characters";
