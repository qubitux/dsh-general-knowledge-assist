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

/** Default local loopback bind address for the embedded Excalidraw server. */
export const DEFAULT_EXCALIDRAW_HOST = '127.0.0.1' as const

/** Default local port for the embedded Excalidraw canvas server. */
export const DEFAULT_EXCALIDRAW_PORT = 3092 as const

/** Default subdirectory inside `notesDir` where workspace `.excalidraw` scenes are saved. */
export const DEFAULT_DIAGRAMS_DIR = 'diagrams' as const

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
  /** Local host address for the bundled Excalidraw canvas server (default: `'127.0.0.1'`). */
  excalidrawHost?: string
  /** Preferred local port for the Excalidraw canvas server (default: `3092`, `0` picks any free port). */
  excalidrawPort?: number
  /** Whether to automatically start the local Excalidraw server on plugin load (default: `true`). */
  excalidrawAutoStart?: boolean
  /** Whether to automatically register the bundled `excalidraw` MCP server into DSH (default: `true`). */
  excalidrawMcpEnabled?: boolean
  /** Subdirectory inside `notesDir` storing `.excalidraw` scene files (default: `'diagrams'`). */
  diagramsDir?: string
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
  /** Resolved local bind address for Excalidraw canvas server. */
  readonly excalidrawHost: string
  /** Resolved preferred local TCP port for Excalidraw canvas server. */
  readonly excalidrawPort: number
  /** Whether local Excalidraw canvas server starts automatically. */
  readonly excalidrawAutoStart: boolean
  /** Whether bundled Excalidraw MCP server auto-registers into DSH mcpManager. */
  readonly excalidrawMcpEnabled: boolean
  /** Resolved subdirectory under `notesDir` for `.excalidraw` scene files. */
  readonly diagramsDir: string
}

/**
 * Validate and normalize raw plugin configuration from `cordis.patch.yml`.
 * @param raw - Partial config object supplied by Cordis.
 * @returns Normalized immutable configuration object.
 * @throws {RangeError} When numeric options fall outside valid bounds.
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

  /** Local host bind address for the Excalidraw canvas server. */
  const excalidrawHost = typeof raw.excalidrawHost === 'string' && raw.excalidrawHost.trim().length > 0
    ? raw.excalidrawHost.trim()
    : DEFAULT_EXCALIDRAW_HOST

  /** Candidate preferred local TCP port for Excalidraw. */
  const excalidrawPort = raw.excalidrawPort ?? DEFAULT_EXCALIDRAW_PORT
  if (!Number.isInteger(excalidrawPort) || excalidrawPort < 0 || excalidrawPort > 65535) {
    throw new RangeError(
      `Invalid config.excalidrawPort (${String(excalidrawPort)}): expected an integer between 0 and 65535.`,
    )
  }

  /** Whether to auto-start the local Excalidraw canvas service. */
  const excalidrawAutoStart = raw.excalidrawAutoStart ?? true

  /** Whether to auto-register the bundled Excalidraw MCP stdio server. */
  const excalidrawMcpEnabled = raw.excalidrawMcpEnabled ?? true

  /** Normalized subdirectory under `notesDir` for saved diagrams. */
  const diagramsDir = typeof raw.diagramsDir === 'string' && raw.diagramsDir.trim().length > 0
    ? raw.diagramsDir.trim()
    : DEFAULT_DIAGRAMS_DIR

  return Object.freeze({
    notesDir: rawNotesDir,
    maxQuizQuestions,
    passRatio,
    teachingProtocolOverride,
    excalidrawHost,
    excalidrawPort,
    excalidrawAutoStart,
    excalidrawMcpEnabled,
    diagramsDir,
  })
}
