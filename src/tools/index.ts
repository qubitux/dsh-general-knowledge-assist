/**
 * Barrel registration helper for all six learning-coach DSH tools.
 * Every registration is Cordis effect-based and automatically unregisters on plugin unload.
 * @module tools/index
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedLearningCoachConfig } from '../config.ts'
import { createEduDiagnoseTool } from './edu-diagnose.ts'
import { createEduNotesTool } from './edu-notes.ts'
import { createEduPlanTool } from './edu-plan.ts'
import { createEduProgressTool } from './edu-progress.ts'
import { createEduQuizTool } from './edu-quiz.ts'
import { createEduTeachTool } from './edu-teach.ts'

/**
 * Register all six `edu_*` tools on `ctx.tools`.
 * @param ctx - Cordis plugin context with `tools` service injected.
 * @param config - Resolved plugin configuration.
 * @returns Array of Cordis effect disposers in registration order.
 */
export function registerEduTools(
  ctx: Context,
  config: ResolvedLearningCoachConfig,
): Array<() => void> {
  /** All six tool definitions instantiated with shared runtime context and config. */
  const definitions = [
    createEduDiagnoseTool(ctx, config),
    createEduPlanTool(ctx, config),
    createEduTeachTool(ctx, config),
    createEduQuizTool(ctx, config),
    createEduNotesTool(ctx, config),
    createEduProgressTool(ctx, config),
  ]

  return definitions.map(definition => ctx.tools.register(definition))
}

export {
  createEduDiagnoseTool,
  createEduPlanTool,
  createEduTeachTool,
  createEduQuizTool,
  createEduNotesTool,
  createEduProgressTool,
}
