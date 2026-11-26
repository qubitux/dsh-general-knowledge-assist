/**
 * Typed domain errors for the learning-coach plugin.
 * Exposes a stable `code` property so DSH tool normalization and replay preserve structured error identity.
 * @module errors
 */

/** Stable machine-readable error codes emitted by `dsh-plugin-learning-coach`. */
export type EduErrorCode =
  | 'EDU_PATH_BOUNDARY'
  | 'EDU_INVALID_IDENTIFIER'
  | 'EDU_DAG_CYCLE'
  | 'EDU_DAG_MISSING_PREREQ'
  | 'EDU_DUPLICATE_MODULE_ID'
  | 'EDU_NOTE_ALREADY_EXISTS'
  | 'EDU_COURSE_NOT_FOUND'
  | 'EDU_QUIZ_LIMIT_EXCEEDED'
  | 'EDU_QUIZ_INVALID_QUESTION'

/**
 * Base error class for domain and boundary violations in `edu_*` tools.
 */
export class EduDomainError extends Error {
  /** Stable machine-readable error code for programmatic routing and rendering. */
  readonly code: EduErrorCode

  /**
   * Create a typed learning-coach domain error.
   * @param message - Human- and model-readable error explanation.
   * @param code - Stable domain error code.
   * @param options - Optional standard error cause options.
   */
  constructor(message: string, code: EduErrorCode, options?: ErrorOptions) {
    super(message, options)
    this.name = 'EduDomainError'
    this.code = code
  }
}

/**
 * Raised when a path attempts to escape the configured `notesDir` or uses an absolute/traversal segment.
 */
export class PathBoundaryError extends EduDomainError {
  /**
   * Create a path containment violation error.
   * @param message - Description of the rejected path input.
   */
  constructor(message: string) {
    super(message, 'EDU_PATH_BOUNDARY')
    this.name = 'PathBoundaryError'
  }
}

/**
 * Raised when `edu_plan` prerequisites contain a directed cycle.
 */
export class DagCycleError extends EduDomainError {
  /** Ordered sequence of module IDs forming the detected cycle (first equals last). */
  readonly cyclePath: readonly string[]

  /**
   * Create a DAG cycle conflict error with the exact cyclic dependency chain.
   * @param cyclePath - Module ID sequence forming the cycle, e.g. `['m1', 'm2', 'm1']`.
   */
  constructor(cyclePath: readonly string[]) {
    /** Formatted arrow chain showing the cycle clearly to model and user. */
    const chain = cyclePath.join(' -> ')
    super(
      `学习路线存在前置依赖环路（非 DAG），无法保存大纲。冲突环路：${chain}。请移除或调整循环依赖后重新调用 edu_plan。`,
      'EDU_DAG_CYCLE',
    )
    this.name = 'DagCycleError'
    this.cyclePath = Object.freeze([...cyclePath])
  }
}

/**
 * Raised when `edu_notes` attempts to overwrite an existing module note without `replace: true`.
 */
export class NoteAlreadyExistsError extends EduDomainError {
  /** Module identifier whose class note already exists in `notes.md`. */
  readonly moduleId: string

  /**
   * Create a duplicate-note protection error.
   * @param moduleId - Module ID that already has a recorded note section.
   */
  constructor(moduleId: string) {
    super(
      `模块 "${moduleId}" 的课堂笔记已存在于 notes.md 中。为防止误覆盖，重复写入已被拒绝；若确认需要覆写，请显式传入 replace: true。`,
      'EDU_NOTE_ALREADY_EXISTS',
    )
    this.name = 'NoteAlreadyExistsError'
    this.moduleId = moduleId
  }
}
