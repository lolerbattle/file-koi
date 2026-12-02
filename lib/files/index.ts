/**
 * FileMaster file type detection: the single source of truth for which
 * files the service accepts. Framework-free; safe to run on a server.
 *
 *   const imagePolicy = createFilePolicy(["webp", "jpg", "png", "heic"]);
 *   const result = await validateFile(file, imagePolicy);
 *   if (!result.ok) showError(result.message);
 */
export {
  FILE_TYPES,
  fileTypeForExtension,
  getFileType,
  isFileTypeId,
  type FileCategory,
  type FileType,
  type FileTypeDefinition,
  type FileTypeId,
} from "./fileTypes";
export { detectFileType, HEAD_BYTES } from "./detect";
export {
  createFilePolicy,
  MAX_FILE_BYTES,
  type FilePolicy,
  type FilePolicyOptions,
} from "./policy";
export { validateFile } from "./validate";
export {
  checkFilename,
  filenameForDisplay,
  MAX_FILENAME_LENGTH,
  type FilenameCheck,
  type FilenameIssue,
} from "./filename";
export {
  ERROR_CODES,
  type DetectionResult,
  type ErrorCode,
  type FileFailure,
  type ValidationResult,
} from "./results";
