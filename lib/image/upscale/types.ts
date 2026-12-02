export type UpscaleMethod = "standard" | "ai-quick" | "ai-best";
export type AiMethod = Exclude<UpscaleMethod, "standard">;
export type UpscaleScale = 2 | 4;
export type OutputType = "png" | "jpeg";

export type UpscaleErrorCode =
  | "not-image"
  | "broken"
  | "too-big"
  /** Offline and the AI files haven't been saved on this device yet. */
  | "model-unavailable"
  | "out-of-memory"
  | "failed";

export type WorkerRequest =
  | { type: "upscale"; file: File; method: UpscaleMethod; scale: UpscaleScale }
  /** Re-save a finished picture (PNG) in another format. */
  | { type: "reencode"; blob: Blob; format: OutputType }
  /** Download and save an AI option's files so it works offline later. */
  | { type: "prepare"; method: AiMethod };

export type UpscaleStage = "downloading" | "starting" | "enlarging" | "finishing";

export type WorkerResponse =
  | { type: "stage"; stage: UpscaleStage }
  | { type: "download"; loaded: number; total: number }
  | { type: "progress"; done: number; total: number }
  | {
      type: "done";
      blob: Blob;
      width: number;
      height: number;
      originalWidth: number;
      originalHeight: number;
      /** Which hardware path actually ran, e.g. "webgpu", "webgl", "wasm", "canvas". */
      backend: string;
    }
  | { type: "encoded"; blob: Blob; format: OutputType }
  | { type: "prepared" }
  | { type: "error"; error: UpscaleErrorCode; detail?: string };
