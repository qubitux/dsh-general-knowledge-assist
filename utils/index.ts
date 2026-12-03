/**
 * Shared utility modules for `dsh_plugins`.
 * @module utils
 */

export {
  OnnxDownloadError,
  OnnxModelDownloader,
  cleanupPartialDownload,
  computeFileSha256,
  downloadFileResumable,
  downloadOnnxModel,
  getFileDownloadState,
  getMetaFilePath,
  getPartFilePath,
} from './onnx-downloader.ts'

export type {
  DownloadProgress,
  FileDownloadState,
  ModelBundleProgress,
  OnnxDownloadErrorCode,
  OnnxModelDownloadOptions,
  OnnxModelDownloadResult,
  OnnxModelFileSpec,
  ResumableDownloadOptions,
  ResumableDownloadResult,
} from './onnx-downloader.ts'

export {
  DEFAULT_MODELS_API_ENDPOINT,
  getModels,
} from './getModels.ts'

export type {
  ConfiguredModelCatalogItem,
  ConfiguredModelEntry,
  ConfiguredModelProviderGroup,
  ConfiguredModelReasoningOption,
  ConfiguredModelSelection,
  ConfiguredModelsResult,
  GetModelsOptions,
  ModelCatalogRemoteSessionLike,
} from './getModels.ts'
