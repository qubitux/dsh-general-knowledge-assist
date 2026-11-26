/**
 * Tool 6: `edu_progress` — Course progress tracker & syllabus reconciliation tool.
 * Reads `syllabus.md` and `quizzes.md`, enforces the invariant that only modules reaching
 * `passRatio` are marked `[x]`, and determines the next DAG-ready module to study.
 * @module tools/edu-progress
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ResolvedLearningCoachConfig } from '../config.ts'
import { assertValidCourseId } from '../path-guard.ts'
import { readEduModeState, writeEduModeState } from '../session-state.ts'
import { loadQuizHistory, syncSyllabusCompletions } from '../storage.ts'

/**
 * Build the `edu_progress` DSH tool definition.
 * @param ctx - Cordis plugin context.
 * @param config - Resolved plugin configuration (`passRatio`, `notesDir`).
 * @returns Registry-ready `ToolDefinition` for `edu_progress`.
 */
export function createEduProgressTool(
  ctx: Context,
  config: ResolvedLearningCoachConfig,
): ToolDefinition {
  return defineTool({
    name: 'edu_progress',
    description:
      '在 learning-coach Skill 的【进度同步与恢复阶段】调用（包括会话 resume/fork 后恢复学习状态、进入下一模块前检查前置依赖、或学习者询问当前进度）。读取 syllabus.md 与 quizzes.md，仅将测验达标（>= passRatio）的模块同步标记为 [x]，并返回已完成列表、待学列表、下一个满足前置依赖的模块及未通过测验积压列表。',
    parameters: {
      courseId: {
        type: 'string',
        required: true,
        description: '课程 slug（若会话已恢复，可与 edu/mode 中的当前课程一致）。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          completed: {
            type: 'array',
            required: true,
            description: '测验达标并标记为 [x] 的模块 ID 列表。',
            items: { type: 'string' },
          },
          pending: {
            type: 'array',
            required: true,
            description: '尚未达标（仍为 [ ]）的模块 ID 列表。',
            items: { type: 'string' },
          },
          nextModule: {
            oneOf: [
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  id: { type: 'string', required: true },
                  title: { type: 'string', required: true },
                },
              },
              { type: 'null' },
            ],
            required: true,
            description: '下一个前置依赖已满足的待学模块；全部完成时为 null。',
          },
          quizBacklog: {
            type: 'array',
            required: true,
            description: '已参加测验但尚未达到 passRatio、亟需复讲复测的模块 ID 列表。',
            items: { type: 'string' },
          },
        },
      },
      render: (args, value) => {
        /** Total module count across completed and pending buckets. */
        const total = value.completed.length + value.pending.length
        /** Formatted next-module recommendation line. */
        const nextLine = value.nextModule
          ? `${value.nextModule.id} — ${value.nextModule.title}`
          : '全部模块已完成！'

        return [
          {
            type: 'text',
            text: [
              `课程进度报告（${args.courseId}）：${value.completed.length}/${total} 模块已达标`,
              `- 已完成 ([x]): ${value.completed.length > 0 ? value.completed.join(', ') : '无'}`,
              `- 待学习 ([ ]): ${value.pending.length > 0 ? value.pending.join(', ') : '无'}`,
              `- 下一个推荐模块: ${nextLine}`,
              `- 未通过测验积压: ${value.quizBacklog.length > 0 ? value.quizBacklog.join(', ') : '无'}`,
            ].join('\n'),
          },
        ]
      },
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()

      /** Validated course slug. */
      const courseId = assertValidCourseId(args.courseId)
      /** Calling live session, if any. */
      const session = exec.agent?.session

      /** Folded session-level mode state; re-sync if resumed into a different/inactive state. */
      const sessionState = readEduModeState(session)
      if (session && (!sessionState.active || sessionState.courseId !== courseId)) {
        writeEduModeState(session, { active: true, courseId })
      }

      /** Chronological quiz attempts parsed from `quizzes.md`. */
      const quizHistory = await loadQuizHistory(ctx, session, config, courseId, exec.signal)

      /** Highest recorded score per module across all quiz attempts. */
      const bestScoreByModule = new Map<string, number>()
      for (const attempt of quizHistory) {
        /** Prior best score observed for `attempt.moduleId`. */
        const prev = bestScoreByModule.get(attempt.moduleId) ?? -1
        if (attempt.score > prev) {
          bestScoreByModule.set(attempt.moduleId, attempt.score)
        }
      }

      /** Set of module IDs strictly satisfying `score >= config.passRatio`. */
      const passedModuleIds = new Set<string>()
      for (const [moduleId, bestScore] of bestScoreByModule.entries()) {
        if (bestScore >= config.passRatio) {
          passedModuleIds.add(moduleId)
        }
      }

      /** Reconciled syllabus modules whose `[x]` flags reflect ONLY passed quizzes. */
      const syllabus = await syncSyllabusCompletions(
        ctx,
        session,
        config,
        courseId,
        passedModuleIds,
        exec.signal,
      )

      /** Ordered completed module IDs. */
      const completed = syllabus.filter(mod => mod.completed).map(mod => mod.id)
      /** Ordered pending module IDs. */
      const pendingModules = syllabus.filter(mod => !mod.completed)
      /** Pending module IDs list. */
      const pending = pendingModules.map(mod => mod.id)
      /** Completed ID lookup set for prerequisite satisfaction checks. */
      const completedSet = new Set<string>(completed)

      /** Modules attempted in `quizzes.md` that have NOT yet reached `passRatio`. */
      const quizBacklog = syllabus
        .filter(mod => !mod.completed && bestScoreByModule.has(mod.id))
        .map(mod => mod.id)

      /** First pending module whose DAG prerequisites are all completed (fallback: first pending). */
      const readyModule = pendingModules.find(mod =>
        mod.prerequisites.every(prereq => completedSet.has(prereq)),
      ) ?? pendingModules[0] ?? null

      return {
        completed,
        pending,
        nextModule: readyModule ? { id: readyModule.id, title: readyModule.title } : null,
        quizBacklog,
      }
    },
  })
}
