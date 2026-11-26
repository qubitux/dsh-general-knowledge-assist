/**
 * Plugin configuration types and default value resolution for `dsh-plugin-learning-coach`.
 * @module config
 */

/** Default workspace-relative directory where course artifacts are stored. */
export const DEFAULT_NOTES_DIR = 'edu-notes' as const

/** Default upper bound on quiz questions accepted per `edu_quiz` invocation. */
export const DEFAULT_MAX_QUIZ_QUESTIONS = 6 as const

/** Default minimum score ratio (0-1) required to pass a module quiz. */
export const DEFAULT_PASS_RATIO = 0.8 as const

/**
 * User-configurable options exposed in `cordis.patch.yml`.
 */
export interface LearningCoachConfig {
  /** Workspace-relative directory for course notes and progress files (default: `'edu-notes'`). */
  notesDir?: string
  /** Maximum number of questions allowed in a single `edu_quiz` call (default: `6`). */
  maxQuizQuestions?: number
  /** Passing threshold in `[0, 1]` required to advance to the next module (default: `0.8`). */
  passRatio?: number
  /** Optional Markdown body that completely replaces the built-in `skills/learning-coach/SKILL.md` protocol. */
  teachingProtocolOverride?: string
}

/**
 * Validated, fully resolved runtime configuration with defaults applied.
 */
export interface ResolvedLearningCoachConfig {
  /** Normalized workspace-relative root folder for all course artifacts. */
  readonly notesDir: string
  /** Positive integer cap on quiz questions per quiz call. */
  readonly maxQuizQuestions: number
  /** Passing score ratio strictly within `(0, 1]`. */
  readonly passRatio: number
  /** Optional custom teaching protocol Markdown body, trimmed or `undefined`. */
  readonly teachingProtocolOverride?: string
}

/**
 * Validate and normalize raw plugin configuration from `cordis.patch.yml`.
 * @param raw - Partial config object supplied by Cordis.
 * @returns Normalized immutable configuration object.
 * @throws {RangeError} When `maxQuizQuestions` or `passRatio` falls outside valid bounds.
 */
export function resolveConfig(raw: LearningCoachConfig = {}): ResolvedLearningCoachConfig {
  /** Candidate notes directory string before trimming. */
  const rawNotesDir = typeof raw.notesDir === 'string' && raw.notesDir.trim().length > 0
    ? raw.notesDir.trim()
    : DEFAULT_NOTES_DIR

  /** Candidate maximum quiz question count. */
  const maxQuizQuestions = raw.maxQuizQuestions ?? DEFAULT_MAX_QUIZ_QUESTIONS
  if (!Number.isInteger(maxQuizQuestions) || maxQuizQuestions < 1 || maxQuizQuestions > 50) {
    throw new RangeError(
      `Invalid config.maxQuizQuestions (${String(maxQuizQuestions)}): expected an integer between 1 and 50.`,
    )
  }

  /** Candidate passing score threshold. */
  const passRatio = raw.passRatio ?? DEFAULT_PASS_RATIO
  if (typeof passRatio !== 'number' || !Number.isFinite(passRatio) || passRatio <= 0 || passRatio > 1) {
    throw new RangeError(
      `Invalid config.passRatio (${String(passRatio)}): expected a finite number in (0, 1].`,
    )
  }

  /** Trimmed protocol override text, or `undefined` when omitted/blank. */
  const teachingProtocolOverride = typeof raw.teachingProtocolOverride === 'string'
    && raw.teachingProtocolOverride.trim().length > 0
    ? raw.teachingProtocolOverride.trim()
    : undefined

  return Object.freeze({
    notesDir: rawNotesDir,
    maxQuizQuestions,
    passRatio,
    teachingProtocolOverride,
  })
}
