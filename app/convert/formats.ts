/**
 * The formats the converter reads and creates, and which conversions make
 * sense: images convert to other image formats or to an HTML page, HTML
 * pages to images, and MP4 videos to MP3 audio.
 */

/** Image formats that can be converted from. */
export type ImageFormat = "png" | "jpeg" | "webp" | "avif";
/** Image formats that can be created (browsers can't create AVIF files). */
export type ImageOutputFormat = Exclude<ImageFormat, "avif">;

/** Everything that can be converted from. */
export type SourceFormat = ImageFormat | "mp4" | "html";
/** Everything that can be converted to. */
export type OutputFormat = ImageOutputFormat | "html" | "mp3";

export const FORMATS: Record<
  SourceFormat | OutputFormat,
  { label: string; mime: string; extension: string }
> = {
  png: { label: "PNG", mime: "image/png", extension: "png" },
  jpeg: { label: "JPEG", mime: "image/jpeg", extension: "jpg" },
  webp: { label: "WebP", mime: "image/webp", extension: "webp" },
  avif: { label: "AVIF", mime: "image/avif", extension: "avif" },
  html: { label: "HTML", mime: "text/html", extension: "html" },
  mp4: { label: "MP4", mime: "video/mp4", extension: "mp4" },
  mp3: { label: "MP3", mime: "audio/mpeg", extension: "mp3" },
};

export const OUTPUT_FORMATS: OutputFormat[] = ["png", "jpeg", "webp", "html", "mp3"];

export function isVideo(format: SourceFormat): format is "mp4" {
  return format === "mp4";
}

/** Whether a file in one format can be converted to the other. */
export function canConvert(from: SourceFormat, to: OutputFormat): boolean {
  if (from === to) return false;
  // Videos only become MP3, and only videos do.
  if (isVideo(from) || to === "mp3") return isVideo(from) && to === "mp3";
  // Images become other images or HTML; HTML pages become images.
  return true;
}

/** Whether the quality setting applies when creating this format. */
export function hasQuality(format: OutputFormat): boolean {
  return format === "jpeg" || format === "webp";
}

/** "holiday.photo.png" + "webp" → "holiday.photo.webp" */
export function outputName(originalName: string, target: OutputFormat): string {
  const dot = originalName.lastIndexOf(".");
  const base = dot > 0 ? originalName.slice(0, dot) : originalName;
  return `${base || (target === "mp3" ? "audio" : "image")}.${FORMATS[target].extension}`;
}

/** A problem worth showing to the user as-is. */
export class ConversionError extends Error {}
