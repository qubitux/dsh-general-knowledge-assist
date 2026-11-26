/**
 * Main DeepSeek Harness (DSH) host plugin entrypoint for `dsh-plugin-learning-coach`.
 * Exports `name`, `inject`, and `apply(ctx, config)` per DSH Cordis bundle conventions.
 * @module index
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-user-questions'
import { resolveConfig, type LearningCoachConfig, type ResolvedLearningCoachConfig } from './config.ts'
import { readEduModeState } from './session-state.ts'
import { registerLearningCoachSkill } from './skill-loader.ts'
import { ensureWritableNotesRoot } from './storage.ts'
import { registerEduTools } from './tools/index.ts'

/** Unique Cordis plugin identifier for `dsh-plugin-learning-coach`. */
export const name = 'dsh-plugin-learning-coach'

/** Required DSH services injected before `apply(ctx, config)` runs. */
export const inject = ['tools'] as const

/**
 * Mount the learning-coach host plugin into a DSH Cordis runtime context.
 * - Registers all six `edu_*` model-callable tools via `ctx.tools.register` (effect-scoped).
 * - Registers the `learning-coach` Skill (honoring `config.teachingProtocolOverride`).
 * - Listens to `session/created` to fold `edu/mode` state on resume/fork and re-apply
 *   runtime-only `ctx.sandboxPolicy.registerWritableRoot` grants automatically.
 *
 * @param ctx - Active Cordis plugin context.
 * @param rawConfig - Optional configuration supplied via `cordis.patch.yml`.
 */
export function apply(ctx: Context, rawConfig: LearningCoachConfig = {}): void {
  /** Validated configuration with defaults applied. */
  const config: ResolvedLearningCoachConfig = resolveConfig(rawConfig)

  // 1. Register all 6 model-facing tools (effect-based; auto-unregistered on plugin unload).
  const toolDisposers = registerEduTools(ctx, config)
  ctx.effect(() => () => {
    for (const dispose of toolDisposers) {
      dispose()
    }
  })

  // 2. Register the bundled `learning-coach` skill (or protocol override) when `ctx.skills` is mounted.
  registerLearningCoachSkill(ctx, config)

  // 3. On session resume or fork, re-register runtime writable root if learning mode is active.
  ctx.on('session/created', (session) => {
    /** Folded last-one-wins learning state reconstructed from the session log. */
    const state = readEduModeState(session)
    if (state.active) {
      void ensureWritableNotesRoot(ctx, session, config).catch(() => {
        // Non-fatal on boot: individual tool calls will re-attempt writable root registration.
      })
    }
  })
}

export { resolveConfig, type LearningCoachConfig, type ResolvedLearningCoachConfig } from './config.ts'
export { validateAndSortSyllabusDag } from './dag.ts'
export {
  DagCycleError,
  EduDomainError,
  NoteAlreadyExistsError,
  PathBoundaryError,
  type EduErrorCode,
} from './errors.ts'
export {
  assertSafeRelativePath,
  assertValidCourseId,
  assertValidModuleId,
  buildPureNotePathPreview,
  resolveCourseFilePath,
  resolveNotesRootDir,
  slugifyTopic,
} from './path-guard.ts'
export {
  EDU_MODE_EVENT_TYPE,
  INITIAL_EDU_MODE_STATE,
  foldEduModeEvents,
  readEduModeState,
  writeEduModeState,
} from './session-state.ts'
export {
  LEARNING_COACH_SKILL_NAME,
  loadLearningCoachSkill,
  parseSkillMarkdown,
  registerLearningCoachSkill,
  resolveBundledSkillPath,
} from './skill-loader.ts'
export {
  DIAGNOSIS_FILE,
  NOTES_FILE,
  QUIZZES_FILE,
  SYLLABUS_FILE,
  appendQuizRecord,
  ensureWritableNotesRoot,
  loadQuizHistory,
  loadSyllabus,
  parseSyllabusMarkdown,
  renderSyllabusMarkdown,
  resolveWorkspaceRoot,
  saveClassNotes,
  saveDiagnosisProfile,
  saveSyllabus,
  saveTeachContent,
  syncSyllabusCompletions,
} from './storage.ts'
export { registerEduTools } from './tools/index.ts'
export type * from './types.ts'
