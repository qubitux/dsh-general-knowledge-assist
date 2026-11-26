/**
 * Strict path confinement and identifier sanitization utilities.
 * Guarantees all file writes remain inside `<workspaceRoot>/<notesDir>` and rejects
 * absolute paths, NUL bytes, and directory traversal (`../`) inputs.
 * @module path-guard
 */

import { isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import { EduDomainError, PathBoundaryError } from './errors.ts'

/** Pattern matching disallowed Windows drive prefixes (e.g. `C:` or `d:\`). */
const DRIVE_PREFIX_PATTERN = /^[a-zA-Z]:/

/** Pattern permitting safe slug characters: lowercase ASCII, digits, and single hyphens. */
const SAFE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Pattern matching safe module identifiers (letters, digits, hyphens, underscores, dots). */
const SAFE_MODULE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/

/**
 * Reject strings containing NUL bytes, absolute paths, drive prefixes, or `..` segments.
 * @param input - Untrusted relative path segment or configured directory string.
 * @param label - Field name shown in error messages.
 * @throws {PathBoundaryError} When the input violates relative-path safety rules.
 */
export function assertSafeRelativePath(input: string, label: string): void {
  if (typeof input !== 'string' || input.trim().length === 0) {
    throw new PathBoundaryError(`${label} 不能为空路径。`)
  }
  if (input.includes('\0')) {
    throw new PathBoundaryError(`${label} 包含非法 NUL 字节，已拒绝写入。`)
  }
  if (isAbsolute(input) || input.startsWith('/') || input.startsWith('\\') || DRIVE_PREFIX_PATTERN.test(input)) {
    throw new PathBoundaryError(`${label} 不允许使用绝对路径："${input}"。`)
  }

  /** Path segments split on both POSIX and Windows separators. */
  const segments = input.split(/[\\/]+/)
  for (const segment of segments) {
    if (segment === '..') {
      throw new PathBoundaryError(`${label} 包含路径穿越片段 ".."："${input}"。`)
    }
  }
}

/**
 * Convert an arbitrary learning topic (Chinese, English, or mixed) into a deterministic,
 * filesystem-safe course slug (`courseId`).
 * @param topic - User-supplied learning topic string.
 * @returns Non-empty safe course slug suitable for a single directory name.
 * @throws {EduDomainError} When the topic is blank.
 */
export function slugifyTopic(topic: string): string {
  /** Trimmed topic text. */
  const trimmed = topic.trim()
  if (trimmed.length === 0) {
    throw new EduDomainError('topic 不能为空。', 'EDU_INVALID_IDENTIFIER')
  }

  /** ASCII portion normalized to lowercase kebab-case. */
  const asciiSlug = trimmed
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)

  if (asciiSlug.length >= 3 && SAFE_SLUG_PATTERN.test(asciiSlug)) {
    return asciiSlug
  }

  /** Short deterministic FNV-1a 32-bit hex hash so non-ASCII topics produce stable slugs. */
  let hash = 0x811c9dc5
  for (let i = 0; i < trimmed.length; i++) {
    hash ^= trimmed.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  /** Unsigned 8-char hex digest of the topic. */
  const hex = (hash >>> 0).toString(16).padStart(8, '0')
  return asciiSlug.length > 0 ? `${asciiSlug}-${hex}` : `course-${hex}`
}

/**
 * Validate a `courseId` to ensure it is a single safe directory name with no traversal.
 * @param courseId - Course identifier supplied by a tool caller.
 * @returns Trimmed valid `courseId`.
 * @throws {PathBoundaryError} When the identifier attempts path traversal or uses an absolute path.
 * @throws {EduDomainError} When the identifier contains disallowed characters.
 */
export function assertValidCourseId(courseId: string): string {
  assertSafeRelativePath(courseId, 'courseId')
  /** Trimmed course identifier. */
  const trimmed = courseId.trim()
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed === '.' || trimmed === '..') {
    throw new PathBoundaryError(`courseId 必须为单级目录名，不允许包含路径分隔符："${courseId}"。`)
  }
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(trimmed)) {
    throw new EduDomainError(
      `无效的 courseId "${courseId}"：仅允许字母、数字、点、下划线和连字符，且长度不超过 64。`,
      'EDU_INVALID_IDENTIFIER',
    )
  }
  return trimmed
}

/**
 * Validate a `moduleId` used as a section key in syllabus, notes, and quiz logs.
 * @param moduleId - Module identifier supplied by a tool caller.
 * @returns Trimmed valid `moduleId`.
 * @throws {EduDomainError} When the identifier is empty or contains unsafe characters.
 */
export function assertValidModuleId(moduleId: string): string {
  /** Trimmed module identifier. */
  const trimmed = typeof moduleId === 'string' ? moduleId.trim() : ''
  if (!SAFE_MODULE_ID_PATTERN.test(trimmed) || trimmed === '.' || trimmed === '..') {
    throw new EduDomainError(
      `无效的 moduleId "${String(moduleId)}"：必须以字母或数字开头，仅包含字母、数字、._-，长度 1-64。`,
      'EDU_INVALID_IDENTIFIER',
    )
  }
  return trimmed
}

/**
 * Resolve the absolute notes root directory `<workspaceRoot>/<notesDir>` and verify
 * it stays strictly inside `workspaceRoot`.
 * @param workspaceRoot - Absolute workspace root directory.
 * @param notesDir - Configured workspace-relative notes directory.
 * @returns Absolute normalized path to the notes root directory.
 * @throws {PathBoundaryError} When `notesDir` escapes `workspaceRoot` or is invalid.
 */
export function resolveNotesRootDir(workspaceRoot: string, notesDir: string): string {
  if (!isAbsolute(workspaceRoot) || workspaceRoot.includes('\0')) {
    throw new PathBoundaryError(`无效的 workspaceRoot："${workspaceRoot}"。`)
  }
  assertSafeRelativePath(notesDir, 'notesDir')

  /** Canonical absolute workspace root path. */
  const canonicalRoot = resolve(workspaceRoot)
  /** Candidate absolute notes root path. */
  const targetDir = resolve(canonicalRoot, normalize(notesDir))
  /** Relative offset from workspace root to target directory. */
  const rel = relative(canonicalRoot, targetDir)

  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new PathBoundaryError(`notesDir "${notesDir}" 超出了工作区边界。`)
  }
  return targetDir
}

/**
 * Resolve a file path inside `<workspaceRoot>/<notesDir>/<courseId>/<fileName>`
 * and enforce strict containment within the notes root directory.
 * @param workspaceRoot - Absolute workspace root directory.
 * @param notesDir - Configured workspace-relative notes directory.
 * @param courseId - Validated course slug.
 * @param fileName - Target artifact filename (e.g. `syllabus.md`).
 * @returns Object containing `notesRootDir`, `courseDir`, `absolutePath`, and POSIX `workspaceRelativePath`.
 * @throws {PathBoundaryError} When any path segment escapes the confined notes root.
 */
export function resolveCourseFilePath(
  workspaceRoot: string,
  notesDir: string,
  courseId: string,
  fileName: string,
): {
  /** Absolute path to `<workspaceRoot>/<notesDir>`. */
  readonly notesRootDir: string
  /** Absolute path to `<workspaceRoot>/<notesDir>/<courseId>`. */
  readonly courseDir: string
  /** Absolute path to the target course file. */
  readonly absolutePath: string
  /** Workspace-relative POSIX path suitable for canonical return values and UI links. */
  readonly workspaceRelativePath: string
} {
  /** Validated course identifier. */
  const safeCourseId = assertValidCourseId(courseId)
  assertSafeRelativePath(fileName, 'fileName')
  if (fileName.includes('/') || fileName.includes('\\')) {
    throw new PathBoundaryError(`文件名不允许包含路径分隔符："${fileName}"。`)
  }

  /** Absolute confined notes root. */
  const notesRootDir = resolveNotesRootDir(workspaceRoot, notesDir)
  /** Absolute course directory. */
  const courseDir = resolve(notesRootDir, safeCourseId)
  /** Absolute target file path. */
  const absolutePath = resolve(courseDir, fileName)

  /** Boundary check ensuring `absolutePath` sits strictly under `notesRootDir`. */
  const relFromNotes = relative(notesRootDir, absolutePath)
  if (relFromNotes === '' || relFromNotes.startsWith('..') || isAbsolute(relFromNotes)) {
    throw new PathBoundaryError(`目标路径 "${absolutePath}" 超出了允许的笔记根目录 "${notesRootDir}"。`)
  }

  /** Workspace-relative path normalized to forward slashes. */
  const workspaceRelativePath = relative(resolve(workspaceRoot), absolutePath).split(sep).join('/')

  return {
    notesRootDir,
    courseDir,
    absolutePath,
    workspaceRelativePath,
  }
}

/**
 * Compute a pure workspace-relative path preview for `notes.md` without I/O or session state.
 * Used by pure presenters (`presentCall` / `presentResult`).
 * @param notesDir - Configured workspace-relative notes directory.
 * @param courseId - Raw course identifier from tool arguments.
 * @returns POSIX relative path `<notesDir>/<courseId>/notes.md`, or `undefined` when invalid.
 */
export function buildPureNotePathPreview(notesDir: string, courseId: string): string | undefined {
  try {
    assertSafeRelativePath(notesDir, 'notesDir')
    /** Sanitized course identifier. */
    const safeCourseId = assertValidCourseId(courseId)
    /** Normalized POSIX notes directory without leading/trailing slashes. */
    const normalizedNotes = notesDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    return `${normalizedNotes}/${safeCourseId}/notes.md`
  } catch {
    return undefined
  }
}
