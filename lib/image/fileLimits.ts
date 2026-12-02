import { MB } from "@/lib/format";

/**
 * Biggest file any image tool accepts (Compress, Upscale, Crop).
 * Separate from the pixel limits (e.g. 50 megapixels), which protect the
 * browser's memory when a picture is opened.
 */
export const IMAGE_MAX_FILE_BYTES = 200 * MB;
