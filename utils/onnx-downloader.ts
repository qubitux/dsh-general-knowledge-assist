/**
 * Crash-safe, resumable ONNX model downloader with HTTP Range support,
 * integrity verification (SHA-256), exponential-backoff retries, and
 * multi-file model bundle orchestration.
 *
 * Uses only Node.js built-in modules (no extra runtime dependencies).
 * Designed to survive unexpected process exits or power loss (crash-safe resumable downloads):
 * - Writes into a `<dest>.part` file and tracks remote validators in `<dest>.part.meta.json`.
 * - Treats the actual on-disk `.part` byte length as the source of truth when resuming.
 * - Flushes data to disk (`fsync`) before atomically renaming `.part` to the final target path.
 *
 * @module utils/onnx-downloader
 */

import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

/** Stable machine-readable error codes emitted by the ONNX downloader. */
export type OnnxDownloadErrorCode =
  | 'ONNX_DOWNLOAD_INVALID_OPTIONS'
  | 'ONNX_DOWNLOAD_HTTP_ERROR'
  | 'ONNX_DOWNLOAD_NETWORK_ERROR'
  | 'ONNX_DOWNLOAD_TIMEOUT'
  | 'ONNX_DOWNLOAD_ABORTED'
  | 'ONNX_DOWNLOAD_CHECKSUM_MISMATCH'
  | 'ONNX_DOWNLOAD_SIZE_MISMATCH'
  | 'ONNX_DOWNLOAD_INVALID_RANGE'

/**
 * Typed error raised by ONNX model download operations.
 */
export class OnnxDownloadError extends Error {
  /** Stable machine-readable error code. */
  readonly code: OnnxDownloadErrorCode

  /** Optional HTTP status code when the failure originates from an HTTP response. */
  readonly statusCode?: number

  /**
   * Create a typed ONNX download error.
   * @param message - Human-readable error description.
   * @param code - Machine-readable error code.
   * @param options - Optional error cause and HTTP status metadata.
   */
  constructor(
    message: string,
    code: OnnxDownloadErrorCode,
    options?: ErrorOptions & { readonly statusCode?: number },
  ) {
    super(message, options)
    this.name = 'OnnxDownloadError'
    this.code = code
    this.statusCode = options?.statusCode
  }
}

/** Progress snapshot emitted during a single-file download. */
export interface DownloadProgress {
  /** Destination file path being downloaded. */
  readonly destPath: string
  /** Source URL being downloaded. */
  readonly url: string
  /** Total bytes currently persisted on disk for this file. */
  readonly downloadedBytes: number
  /** Expected total bytes, or `null` if the server did not report a length. */
  readonly totalBytes: number | null
  /** Completion percentage in `[0, 100]`, or `null` if `totalBytes` is unknown. */
  readonly percent: number | null
  /** Instantaneous transfer speed in bytes per second. */
  readonly bytesPerSecond: number
  /** Whether this transfer resumed from an existing `.part` file. */
  readonly resumed: boolean
  /** 1-based attempt number. */
  readonly attempt: number
}

/** Options for downloading a single file with crash-safe resume support. */
export interface ResumableDownloadOptions {
  /** HTTP(S) URL of the file to download. */
  readonly url: string
  /** Absolute or relative destination file path. */
  readonly destPath: string
  /** Optional expected SHA-256 hex digest (case-insensitive) for integrity verification. */
  readonly sha256?: string
  /** Optional custom HTTP headers (e.g. `Authorization: Bearer ...` for gated HF repos). */
  readonly headers?: Readonly<Record<string, string>>
  /** Maximum number of retry attempts after the initial try (default: `3`). */
  readonly maxRetries?: number
  /** Base delay in milliseconds for exponential backoff between retries (default: `1000`). */
  readonly retryBaseDelayMs?: number
  /** Maximum backoff delay in milliseconds (default: `15000`). */
  readonly retryMaxDelayMs?: number
  /** Idle / connection timeout per request attempt in milliseconds (default: `30000`). */
  readonly timeoutMs?: number
  /** Minimum interval in milliseconds between `onProgress` notifications (default: `100`). */
  readonly progressIntervalMs?: number
  /** When `true`, re-download even if `destPath` already exists (default: `false`). */
  readonly overwrite?: boolean
  /** Optional cooperative cancellation signal. Existing `.part` data is preserved on abort. */
  readonly signal?: AbortSignal
  /** Optional progress callback. */
  readonly onProgress?: (progress: DownloadProgress) => void
  /** Optional custom `fetch` implementation (useful for proxies or unit tests). */
  readonly fetchImpl?: typeof fetch
}

/** Result returned after a single-file resumable download completes. */
export interface ResumableDownloadResult {
  /** Resolved absolute destination path. */
  readonly destPath: string
  /** Source URL used for download. */
  readonly url: string
  /** Final file size in bytes. */
  readonly totalBytes: number
  /** Whether the download resumed from a pre-existing `.part` file. */
  readonly resumed: boolean
  /** Whether the download was skipped because a valid destination file already existed. */
  readonly skipped: boolean
  /** Verified SHA-256 hex digest (populated when `sha256` was provided). */
  readonly sha256?: string
}

/** Local status of a downloadable file on disk. */
export interface FileDownloadState {
  /** Resolved destination path. */
  readonly destPath: string
  /** Temporary partial file path (`<destPath>.part`). */
  readonly partPath: string
  /** Whether the completed target file already exists. */
  readonly completed: boolean
  /** Existing partial bytes on disk (`0` if no `.part` file exists). */
  readonly partialBytes: number
  /** Known total bytes from `.part.meta.json`, or `null` if unavailable. */
  readonly totalBytes: number | null
  /** Saved ETag validator, if any. */
  readonly etag?: string
  /** Saved Last-Modified validator, if any. */
  readonly lastModified?: string
}

/** Descriptor for a single file belonging to an ONNX model bundle. */
export interface OnnxModelFileSpec {
  /**
   * Relative path inside the model directory (e.g. `onnx/model_quantized.onnx`, `tokenizer.json`).
   * Also used to construct the URL when `url` is omitted and `baseUrl` is configured.
   */
  readonly relativePath: string
  /** Explicit download URL. Overrides `baseUrl + relativePath` when specified. */
  readonly url?: string
  /** Optional expected SHA-256 hex digest. */
  readonly sha256?: string
}

/** Aggregate progress snapshot for a multi-file ONNX model download. */
export interface ModelBundleProgress {
  /** Relative path of the file that triggered this progress update. */
  readonly currentFile: string
  /** Number of files already completed in the bundle. */
  readonly completedFiles: number
  /** Total number of files in the bundle. */
  readonly totalFiles: number
  /** Progress details for the active file. */
  readonly fileProgress: DownloadProgress
}

/** Options for downloading an ONNX model bundle (model + tokenizer + config files). */
export interface OnnxModelDownloadOptions {
  /** Target local directory where model files will be stored. */
  readonly targetDir: string
  /**
   * Optional base URL used to resolve `file.relativePath` when `file.url` is not specified.
   * For example: `https://huggingface.co/BAAI/bge-small-zh-v1.5/resolve/main`
   * or a mirror like `https://hf-mirror.com/BAAI/bge-small-zh-v1.5/resolve/main`.
   */
  readonly baseUrl?: string
  /** Ordered list of files to download for this model. */
  readonly files: readonly OnnxModelFileSpec[]
  /** Optional shared HTTP headers applied to every file request. */
  readonly headers?: Readonly<Record<string, string>>
  /** Maximum concurrent file downloads (default: `2`). */
  readonly concurrency?: number
  /** Maximum retries per file (default: `3`). */
  readonly maxRetries?: number
  /** Base backoff delay in milliseconds (default: `1000`). */
  readonly retryBaseDelayMs?: number
  /** Idle / connection timeout per request in milliseconds (default: `30000`). */
  readonly timeoutMs?: number
  /** When `true`, re-download files even if they already exist (default: `false`). */
  readonly overwrite?: boolean
  /** Optional cooperative cancellation signal. */
  readonly signal?: AbortSignal
  /** Optional aggregate progress callback. */
  readonly onProgress?: (progress: ModelBundleProgress) => void
  /** Optional custom `fetch` implementation. */
  readonly fetchImpl?: typeof fetch
}

/** Result returned after an ONNX model bundle finishes downloading. */
export interface OnnxModelDownloadResult {
  /** Resolved absolute target directory. */
  readonly targetDir: string
  /** Per-file download results in the same order as `options.files`. */
  readonly files: readonly ResumableDownloadResult[]
}

/** Metadata persisted alongside `<destPath>.part` for safe resume validation. */
interface PartialDownloadMeta {
  readonly url: string
  readonly etag?: string
  readonly lastModified?: string
  readonly totalBytes: number | null
  readonly updatedAt: string
}

/** Default retry count after the initial attempt. */
const DEFAULT_MAX_RETRIES = 3

/** Default initial exponential backoff delay (ms). */
const DEFAULT_RETRY_BASE_DELAY_MS = 1000

/** Default maximum exponential backoff delay (ms). */
const DEFAULT_RETRY_MAX_DELAY_MS = 15_000

/** Default per-request / idle read timeout (ms). */
const DEFAULT_TIMEOUT_MS = 30_000

/** Default progress callback throttle interval (ms). */
const DEFAULT_PROGRESS_INTERVAL_MS = 100

/** Default concurrency for multi-file bundle downloads. */
const DEFAULT_BUNDLE_CONCURRENCY = 2

/** Suffix for temporary in-progress download files. */
const PART_FILE_SUFFIX = '.part'

/** Suffix for metadata sidecar files. */
const META_FILE_SUFFIX = '.part.meta.json'

/**
 * Compute the `.part` file path for a destination file.
 * @param destPath - Target file path.
 * @returns Temporary `.part` path.
 */
export function getPartFilePath(destPath: string): string {
  return `${destPath}${PART_FILE_SUFFIX}`
}

/**
 * Compute the `.part.meta.json` sidecar path for a destination file.
 * @param destPath - Target file path.
 * @returns Metadata sidecar path.
 */
export function getMetaFilePath(destPath: string): string {
  return `${destPath}${META_FILE_SUFFIX}`
}

/**
 * Read a file's byte size, returning `null` if the file does not exist.
 * @param filePath - Path to inspect.
 * @returns Byte size or `null`.
 */
async function getFileSizeOrNull(filePath: string): Promise<number | null> {
  try {
    const info = await stat(filePath)
    return info.isFile() ? info.size : null
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return null
    }
    throw err
  }
}

/**
 * Read and parse `.part.meta.json`, returning `null` when missing or corrupted.
 * @param metaPath - Path to the metadata JSON file.
 * @returns Parsed metadata or `null`.
 */
async function readMetaOrNull(metaPath: string): Promise<PartialDownloadMeta | null> {
  try {
    const raw = await readFile(metaPath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<PartialDownloadMeta>
    if (typeof parsed.url !== 'string') {
      return null
    }
    return {
      url: parsed.url,
      etag: typeof parsed.etag === 'string' ? parsed.etag : undefined,
      lastModified: typeof parsed.lastModified === 'string' ? parsed.lastModified : undefined,
      totalBytes: typeof parsed.totalBytes === 'number' && Number.isFinite(parsed.totalBytes)
        ? parsed.totalBytes
        : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    }
  } catch {
    return null
  }
}

/**
 * Persist metadata atomically via write-and-rename so sudden power loss never leaves half-written JSON.
 * @param metaPath - Destination metadata file path.
 * @param meta - Metadata payload.
 */
async function writeMetaAtomic(metaPath: string, meta: PartialDownloadMeta): Promise<void> {
  const tmpPath = `${metaPath}.tmp`
  await writeFile(tmpPath, JSON.stringify(meta, null, 2), 'utf8')
  await rename(tmpPath, metaPath)
}

/**
 * Remove a file if it exists, ignoring `ENOENT`.
 * @param filePath - Path to delete.
 */
async function removeIfExists(filePath: string): Promise<void> {
  await rm(filePath, { force: true })
}

/**
 * Flush file data to physical storage (`fsync`) so power loss right after rename cannot corrupt data.
 * @param filePath - Path to sync.
 */
async function fsyncFile(filePath: string): Promise<void> {
  const handle = await open(filePath, 'r+')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/**
 * Compute the lowercase SHA-256 hex digest of a file using streaming I/O (constant memory).
 * @param filePath - Path to hash.
 * @param signal - Optional cancellation signal.
 * @returns Lowercase hex SHA-256 digest.
 */
export async function computeFileSha256(filePath: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  return await new Promise<string>((resolveHash, rejectHash) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)

    const onAbort = (): void => {
      stream.destroy(new OnnxDownloadError('File checksum verification aborted.', 'ONNX_DOWNLOAD_ABORTED'))
    }

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
    }

    const cleanup = (): void => {
      if (signal) {
        signal.removeEventListener('abort', onAbort)
      }
    }

    stream.on('data', (chunk: string | Buffer) => {
      hash.update(chunk)
    })
    stream.on('error', (err) => {
      cleanup()
      rejectHash(err)
    })
    stream.on('end', () => {
      cleanup()
      resolveHash(hash.digest('hex'))
    })
  })
}

/**
 * Parse an HTTP `Content-Range` header.
 * Supports `bytes <start>-<end>/<total>` and `bytes *\/<total>` (used in 416 responses).
 * @param header - Raw `Content-Range` header value.
 * @returns Parsed range info or `null` if invalid/missing.
 */
function parseContentRange(
  header: string | null,
): { readonly start: number | null; readonly end: number | null; readonly total: number | null } | null {
  if (!header) {
    return null
  }
  const trimmed = header.trim()
  const rangeMatch = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(trimmed)
  if (rangeMatch) {
    return {
      start: Number.parseInt(rangeMatch[1], 10),
      end: Number.parseInt(rangeMatch[2], 10),
      total: rangeMatch[3] === '*' ? null : Number.parseInt(rangeMatch[3], 10),
    }
  }
  const unsatisfiedMatch = /^bytes\s+\*\/(\d+)$/i.exec(trimmed)
  if (unsatisfiedMatch) {
    return {
      start: null,
      end: null,
      total: Number.parseInt(unsatisfiedMatch[1], 10),
    }
  }
  return null
}

/**
 * Parse a non-negative integer `Content-Length` header.
 * @param header - Raw `Content-Length` header value.
 * @returns Parsed byte count or `null`.
 */
function parseContentLength(header: string | null): number | null {
  if (!header) {
    return null
  }
  const value = Number.parseInt(header.trim(), 10)
  return Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * Sleep for `ms` milliseconds while respecting `AbortSignal`.
 * @param ms - Duration to wait.
 * @param signal - Optional cancellation signal.
 */
async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return
  }
  signal?.throwIfAborted()
  await new Promise<void>((resolveTimer, rejectTimer) => {
    const timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort)
      }
      resolveTimer()
    }, ms)

    const onAbort = (): void => {
      clearTimeout(timer)
      rejectTimer(new OnnxDownloadError('Download aborted.', 'ONNX_DOWNLOAD_ABORTED', { cause: signal?.reason }))
    }

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })
}

/**
 * Determine whether an HTTP status code is transient and safe to retry.
 * @param status - HTTP status code.
 * @returns `true` if the request should be retried.
 */
function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599)
}

/**
 * Determine whether a caught error is retryable.
 * @param err - Unknown thrown error.
 * @returns `true` if another attempt should be made.
 */
function isRetryableError(err: unknown): boolean {
  if (err instanceof OnnxDownloadError) {
    if (
      err.code === 'ONNX_DOWNLOAD_ABORTED'
      || err.code === 'ONNX_DOWNLOAD_INVALID_OPTIONS'
      || err.code === 'ONNX_DOWNLOAD_CHECKSUM_MISMATCH'
    ) {
      return false
    }
    if (err.code === 'ONNX_DOWNLOAD_HTTP_ERROR' && err.statusCode !== undefined) {
      return isRetryableStatus(err.statusCode)
    }
    return true
  }
  return true
}

/**
 * Validate a relative path inside a model bundle to prevent directory traversal.
 * @param relativePath - Untrusted relative file path.
 * @throws {OnnxDownloadError} When the path is empty, absolute, or escapes `targetDir`.
 */
function assertSafeBundleRelativePath(relativePath: string): void {
  if (!relativePath || relativePath.trim().length === 0) {
    throw new OnnxDownloadError('Model file relativePath must not be empty.', 'ONNX_DOWNLOAD_INVALID_OPTIONS')
  }
  if (relativePath.includes('\0') || relativePath.startsWith('/') || relativePath.startsWith('\\') || /^[a-zA-Z]:/.test(relativePath)) {
    throw new OnnxDownloadError(
      `Model file relativePath must be a safe relative path: "${relativePath}".`,
      'ONNX_DOWNLOAD_INVALID_OPTIONS',
    )
  }
  const segments = relativePath.split(/[\\/]+/)
  if (segments.some((segment) => segment === '..')) {
    throw new OnnxDownloadError(
      `Model file relativePath must not contain "..": "${relativePath}".`,
      'ONNX_DOWNLOAD_INVALID_OPTIONS',
    )
  }
}

/**
 * Inspect the current local download state (completed file or partial `.part` file).
 * @param destPath - Destination file path.
 * @returns Snapshot of local completion and partial progress.
 */
export async function getFileDownloadState(destPath: string): Promise<FileDownloadState> {
  const resolvedDest = resolve(destPath)
  const partPath = getPartFilePath(resolvedDest)
  const metaPath = getMetaFilePath(resolvedDest)

  const [destSize, partSize, meta] = await Promise.all([
    getFileSizeOrNull(resolvedDest),
    getFileSizeOrNull(partPath),
    readMetaOrNull(metaPath),
  ])

  return {
    destPath: resolvedDest,
    partPath,
    completed: destSize !== null,
    partialBytes: partSize ?? 0,
    totalBytes: destSize ?? meta?.totalBytes ?? null,
    etag: meta?.etag,
    lastModified: meta?.lastModified,
  }
}

/**
 * Delete any leftover `.part` and `.part.meta.json` temporary files for a target path.
 * @param destPath - Destination file path.
 */
export async function cleanupPartialDownload(destPath: string): Promise<void> {
  const resolvedDest = resolve(destPath)
  await Promise.all([
    removeIfExists(getPartFilePath(resolvedDest)),
    removeIfExists(getMetaFilePath(resolvedDest)),
  ])
}

/**
 * Verify a completed `.part` file (size + optional SHA-256), `fsync` it, and atomically rename to `destPath`.
 * @param params - Finalization parameters.
 * @returns Verified byte count and optional SHA-256 digest.
 */
async function finalizePartFile(params: {
  readonly partPath: string
  readonly metaPath: string
  readonly destPath: string
  readonly expectedTotalBytes: number | null
  readonly expectedSha256?: string
  readonly signal?: AbortSignal
}): Promise<{ readonly totalBytes: number; readonly sha256?: string }> {
  const { partPath, metaPath, destPath, expectedTotalBytes, expectedSha256, signal } = params
  const finalSize = await getFileSizeOrNull(partPath)
  if (finalSize === null) {
    throw new OnnxDownloadError(`Temporary download file does not exist: ${partPath}`, 'ONNX_DOWNLOAD_SIZE_MISMATCH')
  }
  if (expectedTotalBytes !== null && finalSize !== expectedTotalBytes) {
    throw new OnnxDownloadError(
      `Downloaded file size mismatch: expected ${expectedTotalBytes} bytes, got ${finalSize} bytes.`,
      'ONNX_DOWNLOAD_SIZE_MISMATCH',
    )
  }

  let verifiedSha256: string | undefined
  if (expectedSha256) {
    const actualSha256 = await computeFileSha256(partPath, signal)
    const normalizedExpected = expectedSha256.trim().toLowerCase()
    if (actualSha256 !== normalizedExpected) {
      await Promise.all([removeIfExists(partPath), removeIfExists(metaPath)])
      throw new OnnxDownloadError(
        `SHA-256 verification failed: expected ${normalizedExpected}, got ${actualSha256}; removed corrupted temporary files.`,
        'ONNX_DOWNLOAD_CHECKSUM_MISMATCH',
      )
    }
    verifiedSha256 = actualSha256
  }

  await fsyncFile(partPath)
  await rename(partPath, destPath)
  await removeIfExists(metaPath)

  return { totalBytes: finalSize, sha256: verifiedSha256 }
}

/**
 * Download a single file with HTTP Range resumability, crash-safe atomic commit,
 * exponential-backoff retries, and optional SHA-256 verification.
 *
 * If the process crashes, loses power, or is cancelled via `signal`, the already-written
 * bytes remain intact in `<destPath>.part`; invoking `downloadFileResumable` again with
 * the same `url` and `destPath` automatically resumes from the exact byte offset on disk.
 *
 * @param options - Single-file download configuration.
 * @returns Download completion summary.
 * @throws {OnnxDownloadError} On invalid options, abort, checksum mismatch, or exhausted retries.
 */
export async function downloadFileResumable(
  options: ResumableDownloadOptions,
): Promise<ResumableDownloadResult> {
  if (!options.url || options.url.trim().length === 0) {
    throw new OnnxDownloadError('url must not be empty.', 'ONNX_DOWNLOAD_INVALID_OPTIONS')
  }
  if (!options.destPath || options.destPath.trim().length === 0) {
    throw new OnnxDownloadError('destPath must not be empty.', 'ONNX_DOWNLOAD_INVALID_OPTIONS')
  }

  const resolvedDest = resolve(options.destPath)
  const partPath = getPartFilePath(resolvedDest)
  const metaPath = getMetaFilePath(resolvedDest)
  const fetchFn = options.fetchImpl ?? globalThis.fetch
  const maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_MAX_RETRIES)
  const retryBaseDelayMs = Math.max(0, options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS)
  const retryMaxDelayMs = Math.max(retryBaseDelayMs, options.retryMaxDelayMs ?? DEFAULT_RETRY_MAX_DELAY_MS)
  const timeoutMs = Math.max(1000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const progressIntervalMs = Math.max(0, options.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS)
  const overwrite = options.overwrite ?? false
  const signal = options.signal

  if (signal?.aborted) {
    throw new OnnxDownloadError('Download aborted.', 'ONNX_DOWNLOAD_ABORTED', { cause: signal.reason })
  }

  await mkdir(dirname(resolvedDest), { recursive: true })

  // Fast path: destination already exists and overwrite is disabled.
  if (!overwrite) {
    const existingDestSize = await getFileSizeOrNull(resolvedDest)
    if (existingDestSize !== null) {
      if (options.sha256) {
        const actualSha256 = await computeFileSha256(resolvedDest, signal)
        if (actualSha256 === options.sha256.trim().toLowerCase()) {
          return {
            destPath: resolvedDest,
            url: options.url,
            totalBytes: existingDestSize,
            resumed: false,
            skipped: true,
            sha256: actualSha256,
          }
        }
        // Existing file failed checksum -> remove and re-download cleanly.
        await removeIfExists(resolvedDest)
      } else {
        return {
          destPath: resolvedDest,
          url: options.url,
          totalBytes: existingDestSize,
          resumed: false,
          skipped: true,
        }
      }
    }
  } else {
    // Explicit overwrite discards stale partial artifacts so we fetch fresh content.
    await cleanupPartialDownload(resolvedDest)
  }

  let lastError: unknown
  let resumedAcrossAttempts = false

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    if (signal?.aborted) {
      throw new OnnxDownloadError('Download aborted.', 'ONNX_DOWNLOAD_ABORTED', { cause: signal.reason })
    }

    try {
      const attemptResult = await executeSingleAttempt({
        url: options.url,
        destPath: resolvedDest,
        partPath,
        metaPath,
        sha256: options.sha256,
        headers: options.headers,
        timeoutMs,
        progressIntervalMs,
        attempt,
        signal,
        onProgress: options.onProgress,
        fetchFn,
      })

      return {
        destPath: resolvedDest,
        url: options.url,
        totalBytes: attemptResult.totalBytes,
        resumed: resumedAcrossAttempts || attemptResult.resumed,
        skipped: false,
        sha256: attemptResult.sha256,
      }
    } catch (err) {
      lastError = err

      // If any bytes were written before failure, subsequent retries will resume from `.part`.
      const partSizeAfterFailure = await getFileSizeOrNull(partPath)
      if (partSizeAfterFailure !== null && partSizeAfterFailure > 0) {
        resumedAcrossAttempts = true
      }

      if (attempt > maxRetries || !isRetryableError(err)) {
        throw err instanceof OnnxDownloadError
          ? err
          : new OnnxDownloadError(
              `Download failed: ${err instanceof Error ? err.message : String(err)}`,
              'ONNX_DOWNLOAD_NETWORK_ERROR',
              { cause: err },
            )
      }

      // Exponential backoff with +/-20% jitter.
      const expDelay = Math.min(retryMaxDelayMs, retryBaseDelayMs * 2 ** (attempt - 1))
      const jitter = expDelay * (0.8 + Math.random() * 0.4)
      await sleepAbortable(Math.round(jitter), signal)
    }
  }

  throw lastError instanceof OnnxDownloadError
    ? lastError
    : new OnnxDownloadError('Download failed after reaching the maximum number of retries.', 'ONNX_DOWNLOAD_NETWORK_ERROR', {
        cause: lastError,
      })
}

/**
 * Execute a single HTTP request attempt (resuming from `.part` if present on disk).
 */
async function executeSingleAttempt(params: {
  readonly url: string
  readonly destPath: string
  readonly partPath: string
  readonly metaPath: string
  readonly sha256?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly timeoutMs: number
  readonly progressIntervalMs: number
  readonly attempt: number
  readonly signal?: AbortSignal
  readonly onProgress?: (progress: DownloadProgress) => void
  readonly fetchFn: typeof fetch
}): Promise<{ readonly totalBytes: number; readonly resumed: boolean; readonly sha256?: string }> {
  const {
    url,
    destPath,
    partPath,
    metaPath,
    sha256,
    headers,
    timeoutMs,
    progressIntervalMs,
    attempt,
    signal,
    onProgress,
    fetchFn,
  } = params

  let existingPartSize = (await getFileSizeOrNull(partPath)) ?? 0
  let meta = await readMetaOrNull(metaPath)

  // If `.part` belonged to a different URL, discard it before starting.
  if (existingPartSize > 0 && meta && meta.url !== url) {
    await cleanupPartialDownload(destPath)
    existingPartSize = 0
    meta = null
  }

  const requestHeaders = new Headers(headers)
  const attemptingResume = existingPartSize > 0
  if (attemptingResume) {
    requestHeaders.set('Range', `bytes=${existingPartSize}-`)
    // If we have a strong ETag or Last-Modified, send If-Range so the server returns 200
    // instead of a mismatched 206 if the remote model file was updated.
    const validator = meta?.etag && !meta.etag.startsWith('W/')
      ? meta.etag
      : meta?.lastModified
    if (validator) {
      requestHeaders.set('If-Range', validator)
    }
  }

  // Create a per-attempt AbortController that triggers on either user abort or idle timeout.
  const attemptController = new AbortController()
  let timedOut = false
  let idleTimer: ReturnType<typeof setTimeout> | undefined

  const resetIdleTimer = (): void => {
    if (idleTimer) {
      clearTimeout(idleTimer)
    }
    idleTimer = setTimeout(() => {
      timedOut = true
      attemptController.abort(new OnnxDownloadError(`Download request timed out (${timeoutMs}ms).`, 'ONNX_DOWNLOAD_TIMEOUT'))
    }, timeoutMs)
  }

  const clearIdleTimer = (): void => {
    if (idleTimer) {
      clearTimeout(idleTimer)
      idleTimer = undefined
    }
  }

  const onUserAbort = (): void => {
    attemptController.abort(
      new OnnxDownloadError('Download aborted.', 'ONNX_DOWNLOAD_ABORTED', { cause: signal?.reason }),
    )
  }

  if (signal) {
    if (signal.aborted) {
      onUserAbort()
    } else {
      signal.addEventListener('abort', onUserAbort, { once: true })
    }
  }

  resetIdleTimer()

  try {
    let response: Response
    try {
      response = await fetchFn(url, {
        method: 'GET',
        headers: requestHeaders,
        redirect: 'follow',
        signal: attemptController.signal,
      })
    } catch (err) {
      if (signal?.aborted) {
        throw new OnnxDownloadError('Download aborted.', 'ONNX_DOWNLOAD_ABORTED', { cause: err })
      }
      if (timedOut) {
        throw new OnnxDownloadError(`Download request timed out (${timeoutMs}ms).`, 'ONNX_DOWNLOAD_TIMEOUT', {
          cause: err,
        })
      }
      throw new OnnxDownloadError(
        `Network request failed: ${err instanceof Error ? err.message : String(err)}`,
        'ONNX_DOWNLOAD_NETWORK_ERROR',
        { cause: err },
      )
    }

    // Handle 416 Range Not Satisfiable (e.g. `.part` already holds the complete file, or file shrank).
    if (response.status === 416 && attemptingResume) {
      const parsedRange = parseContentRange(response.headers.get('content-range'))
      await response.body?.cancel().catch(() => {})

      if (parsedRange?.total !== null && parsedRange?.total !== undefined && existingPartSize === parsedRange.total) {
        const finalized = await finalizePartFile({
          partPath,
          metaPath,
          destPath,
          expectedTotalBytes: parsedRange.total,
          expectedSha256: sha256,
          signal,
        })
        onProgress?.({
          destPath,
          url,
          downloadedBytes: finalized.totalBytes,
          totalBytes: finalized.totalBytes,
          percent: 100,
          bytesPerSecond: 0,
          resumed: true,
          attempt,
        })
        return { ...finalized, resumed: true }
      }

      // Local `.part` is larger than remote file or range is invalid -> wipe and let retry fetch fresh.
      await cleanupPartialDownload(destPath)
      throw new OnnxDownloadError(
        'Local partial file range does not match remote file (HTTP 416); temporary files cleared for fresh retry.',
        'ONNX_DOWNLOAD_INVALID_RANGE',
        { statusCode: 416 },
      )
    }

    if (response.status !== 200 && response.status !== 206) {
      await response.body?.cancel().catch(() => {})
      throw new OnnxDownloadError(
        `HTTP request failed with status ${response.status} (${response.statusText || 'Unknown'}): ${url}`,
        'ONNX_DOWNLOAD_HTTP_ERROR',
        { statusCode: response.status },
      )
    }

    const etag = response.headers.get('etag') ?? undefined
    const lastModified = response.headers.get('last-modified') ?? undefined
    const contentLength = parseContentLength(response.headers.get('content-length'))

    let isResuming = false
    let startOffset = 0
    let totalBytes: number | null = null

    if (response.status === 206 && attemptingResume) {
      const parsedRange = parseContentRange(response.headers.get('content-range'))
      if (!parsedRange || parsedRange.start !== existingPartSize) {
        await response.body?.cancel().catch(() => {})
        await cleanupPartialDownload(destPath)
        throw new OnnxDownloadError(
          `Server Content-Range (${response.headers.get('content-range') ?? 'missing'}) does not match local offset ${existingPartSize}.`,
          'ONNX_DOWNLOAD_INVALID_RANGE',
          { statusCode: 206 },
        )
      }
      isResuming = true
      startOffset = existingPartSize
      totalBytes = parsedRange.total ?? (contentLength !== null ? existingPartSize + contentLength : null)
    } else {
      // Server responded 200 OK (either fresh download, server doesn't support Range, or file changed).
      isResuming = false
      startOffset = 0
      totalBytes = contentLength
    }

    // Save remote validators before streaming body so a subsequent crash has up-to-date metadata.
    await writeMetaAtomic(metaPath, {
      url,
      etag,
      lastModified,
      totalBytes,
      updatedAt: new Date().toISOString(),
    })

    if (!response.body) {
      throw new OnnxDownloadError('HTTP response body is empty.', 'ONNX_DOWNLOAD_NETWORK_ERROR')
    }

    const writeStream = createWriteStream(partPath, {
      flags: isResuming ? 'a' : 'w',
    })

    let downloadedBytes = startOffset
    let bytesSinceLastReport = 0
    let lastReportTime = Date.now()
    const reader = response.body.getReader()

    const emitProgress = (force: boolean): void => {
      if (!onProgress) {
        return
      }
      const now = Date.now()
      const elapsedMs = now - lastReportTime
      if (!force && elapsedMs < progressIntervalMs) {
        return
      }
      const bytesPerSecond = elapsedMs > 0
        ? Math.round((bytesSinceLastReport / elapsedMs) * 1000)
        : 0
      const percent = totalBytes !== null && totalBytes > 0
        ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 10000) / 100)
        : totalBytes === 0
          ? 100
          : null

      onProgress({
        destPath,
        url,
        downloadedBytes,
        totalBytes,
        percent,
        bytesPerSecond,
        resumed: isResuming,
        attempt,
      })

      bytesSinceLastReport = 0
      lastReportTime = now
    }

    // Emit initial progress snapshot (especially useful when resuming from > 0 bytes).
    emitProgress(true)

    try {
      while (true) {
        resetIdleTimer()
        const { done, value } = await reader.read()
        if (done) {
          break
        }
        if (value && value.byteLength > 0) {
          const canContinue = writeStream.write(value)
          if (!canContinue) {
            await new Promise<void>((resolveDrain, rejectDrain) => {
              const onDrain = (): void => {
                writeStream.off('error', onError)
                resolveDrain()
              }
              const onError = (err: Error): void => {
                writeStream.off('drain', onDrain)
                rejectDrain(err)
              }
              writeStream.once('drain', onDrain)
              writeStream.once('error', onError)
            })
          }
          downloadedBytes += value.byteLength
          bytesSinceLastReport += value.byteLength
          emitProgress(false)
        }
      }

      // Flush writeStream buffers to OS file descriptor.
      await new Promise<void>((resolveEnd, rejectEnd) => {
        writeStream.once('error', rejectEnd)
        writeStream.end(() => {
          writeStream.off('error', rejectEnd)
          resolveEnd()
        })
      })
    } catch (err) {
      await reader.cancel().catch(() => {})
      // Gracefully flush any chunks already buffered in writeStream so `.part` preserves all received bytes.
      await new Promise<void>((resolveClose) => {
        if (writeStream.destroyed || writeStream.closed) {
          resolveClose()
          return
        }
        writeStream.once('close', () => resolveClose())
        writeStream.once('error', () => resolveClose())
        writeStream.end()
      })
      if (signal?.aborted) {
        throw new OnnxDownloadError('Download aborted.', 'ONNX_DOWNLOAD_ABORTED', { cause: err })
      }
      if (timedOut) {
        throw new OnnxDownloadError(`Download stream idle timeout (${timeoutMs}ms).`, 'ONNX_DOWNLOAD_TIMEOUT', {
          cause: err,
        })
      }
      throw new OnnxDownloadError(
        `Download stream interrupted while reading or writing: ${err instanceof Error ? err.message : String(err)}`,
        'ONNX_DOWNLOAD_NETWORK_ERROR',
        { cause: err },
      )
    }

    const finalized = await finalizePartFile({
      partPath,
      metaPath,
      destPath,
      expectedTotalBytes: totalBytes,
      expectedSha256: sha256,
      signal,
    })

    emitProgress(true)
    return { ...finalized, resumed: isResuming }
  } finally {
    clearIdleTimer()
    if (signal) {
      signal.removeEventListener('abort', onUserAbort)
    }
  }
}

/**
 * High-level component for downloading single ONNX files or multi-file ONNX model bundles
 * (e.g. `model_quantized.onnx` + `tokenizer.json` + `config.json`) with crash-safe resume.
 */
export class OnnxModelDownloader {
  private readonly defaultHeaders?: Readonly<Record<string, string>>
  private readonly defaultMaxRetries: number
  private readonly defaultRetryBaseDelayMs: number
  private readonly defaultTimeoutMs: number
  private readonly fetchImpl?: typeof fetch

  /**
   * Create a reusable ONNX model downloader instance with shared defaults.
   * @param defaults - Optional shared headers, retry, timeout, and fetch settings.
   */
  constructor(defaults?: {
    readonly headers?: Readonly<Record<string, string>>
    readonly maxRetries?: number
    readonly retryBaseDelayMs?: number
    readonly timeoutMs?: number
    readonly fetchImpl?: typeof fetch
  }) {
    this.defaultHeaders = defaults?.headers
    this.defaultMaxRetries = defaults?.maxRetries ?? DEFAULT_MAX_RETRIES
    this.defaultRetryBaseDelayMs = defaults?.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS
    this.defaultTimeoutMs = defaults?.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.fetchImpl = defaults?.fetchImpl
  }

  /**
   * Download a single file with resumable crash-safe persistence.
   * @param options - Single-file download options.
   * @returns Completion result.
   */
  async downloadFile(options: ResumableDownloadOptions): Promise<ResumableDownloadResult> {
    return await downloadFileResumable({
      maxRetries: this.defaultMaxRetries,
      retryBaseDelayMs: this.defaultRetryBaseDelayMs,
      timeoutMs: this.defaultTimeoutMs,
      fetchImpl: this.fetchImpl,
      ...options,
      headers: {
        ...this.defaultHeaders,
        ...options.headers,
      },
    })
  }

  /**
   * Download a multi-file ONNX model bundle into `options.targetDir`.
   * @param options - Model bundle specification and download settings.
   * @returns Ordered download results for every file in the bundle.
   */
  async downloadModel(options: OnnxModelDownloadOptions): Promise<OnnxModelDownloadResult> {
    if (!options.targetDir || options.targetDir.trim().length === 0) {
      throw new OnnxDownloadError('targetDir must not be empty.', 'ONNX_DOWNLOAD_INVALID_OPTIONS')
    }
    if (!options.files || options.files.length === 0) {
      throw new OnnxDownloadError('files list must not be empty.', 'ONNX_DOWNLOAD_INVALID_OPTIONS')
    }

    const resolvedTargetDir = resolve(options.targetDir)
    const normalizedBaseUrl = options.baseUrl?.replace(/\/+$/, '')
    const concurrency = Math.max(1, options.concurrency ?? DEFAULT_BUNDLE_CONCURRENCY)

    // Pre-validate all specs before creating directories or starting network I/O.
    const tasks = options.files.map((file) => {
      assertSafeBundleRelativePath(file.relativePath)
      const url = file.url ?? (normalizedBaseUrl ? `${normalizedBaseUrl}/${file.relativePath}` : undefined)
      if (!url) {
        throw new OnnxDownloadError(
          `File "${file.relativePath}" has no url and baseUrl is not configured.`,
          'ONNX_DOWNLOAD_INVALID_OPTIONS',
        )
      }
      return {
        relativePath: file.relativePath,
        url,
        destPath: join(resolvedTargetDir, file.relativePath),
        sha256: file.sha256,
      }
    })

    await mkdir(resolvedTargetDir, { recursive: true })

    const results: ResumableDownloadResult[] = new Array(tasks.length)
    let nextIndex = 0
    let completedFiles = 0

    const worker = async (): Promise<void> => {
      while (true) {
        const currentIndex = nextIndex++
        if (currentIndex >= tasks.length) {
          return
        }
        const task = tasks[currentIndex]
        const result = await this.downloadFile({
          url: task.url,
          destPath: task.destPath,
          sha256: task.sha256,
          headers: options.headers,
          maxRetries: options.maxRetries ?? this.defaultMaxRetries,
          retryBaseDelayMs: options.retryBaseDelayMs ?? this.defaultRetryBaseDelayMs,
          timeoutMs: options.timeoutMs ?? this.defaultTimeoutMs,
          overwrite: options.overwrite,
          signal: options.signal,
          fetchImpl: options.fetchImpl ?? this.fetchImpl,
          onProgress: options.onProgress
            ? (fileProgress) => {
                options.onProgress?.({
                  currentFile: task.relativePath,
                  completedFiles,
                  totalFiles: tasks.length,
                  fileProgress,
                })
              }
            : undefined,
        })
        results[currentIndex] = result
        completedFiles++
      }
    }

    const workerCount = Math.min(concurrency, tasks.length)
    await Promise.all(Array.from({ length: workerCount }, () => worker()))

    return {
      targetDir: resolvedTargetDir,
      files: results,
    }
  }

  /**
   * Inspect local completion and partial byte state for a file.
   * @param destPath - Target file path.
   * @returns File download state snapshot.
   */
  async getState(destPath: string): Promise<FileDownloadState> {
    return await getFileDownloadState(destPath)
  }

  /**
   * Remove leftover `.part` and `.part.meta.json` files for a target path.
   * @param destPath - Target file path.
   */
  async cleanupPartial(destPath: string): Promise<void> {
    await cleanupPartialDownload(destPath)
  }
}

/**
 * Convenience function to download an ONNX model bundle using default downloader settings.
 * @param options - Model bundle download options.
 * @returns Ordered download results for every file in the bundle.
 */
export async function downloadOnnxModel(
  options: OnnxModelDownloadOptions,
): Promise<OnnxModelDownloadResult> {
  const downloader = new OnnxModelDownloader()
  return await downloader.downloadModel(options)
}
