/**
 * The master allowlist: the ONLY file types FileMaster ever accepts.
 * Anything not positively identified as one of these is rejected.
 */
import {
  detectAvi,
  detectHeic,
  detectJpeg,
  detectMov,
  detectMp3,
  detectMp4,
  detectPdf,
  detectPng,
  detectPptx,
  detectText,
  detectWav,
  detectWebp,
  type Detector,
} from "./signatures";

export type FileCategory = "image" | "document" | "video" | "audio";

export interface FileTypeDefinition {
  readonly id: string;
  /** Short, user-facing name, e.g. "PNG". Safe to show in messages. */
  readonly label: string;
  readonly category: FileCategory;
  /** Lowercase, without the dot. The first one is the preferred extension. */
  readonly extensions: readonly string[];
  readonly mime: string;
  readonly detect: Detector;
  /**
   * A fallback has no signature of its own (plain text). It is only tried
   * when no other detector recognised the file, not even as damaged.
   */
  readonly fallback?: boolean;
}

function freezeRegistry<const T extends readonly FileTypeDefinition[]>(types: T): T {
  for (const t of types) {
    Object.freeze(t.extensions);
    Object.freeze(t);
  }
  return Object.freeze(types) as T;
}

export const FILE_TYPES = freezeRegistry([
  // Images
  { id: "webp", label: "WebP", category: "image", extensions: ["webp"], mime: "image/webp", detect: detectWebp },
  { id: "jpg", label: "JPEG", category: "image", extensions: ["jpg", "jpeg"], mime: "image/jpeg", detect: detectJpeg },
  { id: "png", label: "PNG", category: "image", extensions: ["png"], mime: "image/png", detect: detectPng },
  { id: "heic", label: "HEIC", category: "image", extensions: ["heic"], mime: "image/heic", detect: detectHeic },
  // Documents
  { id: "pdf", label: "PDF", category: "document", extensions: ["pdf"], mime: "application/pdf", detect: detectPdf },
  {
    id: "pptx",
    label: "PowerPoint",
    category: "document",
    extensions: ["pptx"],
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    detect: detectPptx,
  },
  // Video
  { id: "mp4", label: "MP4", category: "video", extensions: ["mp4"], mime: "video/mp4", detect: detectMp4 },
  { id: "mov", label: "MOV", category: "video", extensions: ["mov"], mime: "video/quicktime", detect: detectMov },
  { id: "avi", label: "AVI", category: "video", extensions: ["avi"], mime: "video/x-msvideo", detect: detectAvi },
  // Audio
  { id: "mp3", label: "MP3", category: "audio", extensions: ["mp3"], mime: "audio/mpeg", detect: detectMp3 },
  { id: "wav", label: "WAV", category: "audio", extensions: ["wav"], mime: "audio/wav", detect: detectWav },
  // Text (fallback: identified by elimination, see detectText)
  { id: "txt", label: "Text", category: "document", extensions: ["txt"], mime: "text/plain", detect: detectText, fallback: true },
] as const satisfies readonly FileTypeDefinition[]);

export type FileTypeId = (typeof FILE_TYPES)[number]["id"];
export type FileType = (typeof FILE_TYPES)[number];

const byId = new Map<string, FileType>(FILE_TYPES.map((t) => [t.id, t]));
const byExtension = new Map<string, FileType>(
  FILE_TYPES.flatMap((t) => t.extensions.map((ext) => [ext, t] as const)),
);

export function isFileTypeId(value: unknown): value is FileTypeId {
  return typeof value === "string" && byId.has(value);
}

export function getFileType(id: FileTypeId): FileType {
  return byId.get(id) as FileType;
}

/** Looks up a lowercase extension (no dot) in the master allowlist. */
export function fileTypeForExtension(extension: string): FileType | undefined {
  return byExtension.get(extension);
}
