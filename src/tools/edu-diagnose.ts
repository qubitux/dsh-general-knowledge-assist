/**
 * Tool 1: `edu_diagnose` — Learner diagnostic intake tool.
 * Invoked during the Skill's diagnosis stage to persist a structured learner profile
 * and activate session-level learning mode (`edu/mode`).
 * @module tools/edu-diagnose
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ResolvedLearningCoachConfig } from '../config.ts'
import { EduDomainError } from '../errors.ts'
import { slugifyTopic } from '../path-guard.ts'
import { writeEduModeState } from '../session-state.ts'
import { saveDiagnosisProfile } from '../storage.ts'
import type { DiagnosisProfile } from '../types.ts'

/** Pattern validating simple ISO-8601 calendar dates (`YYYY-MM-DD`) or full ISO timestamps. */
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/

/**
 * Build the `edu_diagnose` DSH tool definition.
 * @param ctx - Cordis plugin context providing sandboxPolicy and session services.
 * @param config - Resolved plugin configuration.
 * @returns Registered-ready `ToolDefinition` for `edu_diagnose`.
 */
export function createEduDiagnoseTool(
  ctx: Context,
  config: ResolvedLearningCoachConfig,
): ToolDefinition {
  return defineTool({
    name: 'edu_diagnose',
    description:
      '在 learning-coach Skill 的【阶段 1：学习者诊断】调用。当用户首次表达“想学/入门/搞懂某个陌生领域”时，在通过简短提问收集完学习者画像后，必须先调用本工具落盘 diagnosis.json 并激活会话学习模式，再根据返回的 courseId 与画像粒度调用 edu_plan 生成学习路线。',
    parameters: {
      topic: {
        type: 'string',
        required: true,
        description: '学习主题或陌生领域名称（如 "量子计算基础" 或 "Rust 异步运行时"）。',
      },
      currentLevel: {
        type: 'string',
        enum: ['零基础', '了解概念', '有相关经验'],
        required: true,
        description: '学习者当前掌握水平。',
      },
      dailyMinutes: {
        type: 'number',
        required: true,
        description: '学习者每天可投入的学习时长（分钟，需大于 0）。',
      },
      deadline: {
        oneOf: [
          { type: 'string', description: '目标截止日期（ISO-8601 格式，例如 2026-12-31）。' },
          { type: 'null', description: '无明确截止日期时传 null。' },
        ],
        required: true,
        description: '目标完成日期（ISO 日期字符串或 null）。',
      },
      goal: {
        type: 'string',
        required: true,
        description: '学习者希望达成的具体学习目标或产出。',
      },
      preferredStyle: {
        type: 'string',
        enum: ['视觉', '文本', '动手', '混合'],
        required: true,
        description: '学习者偏好的讲解与练习方式。',
      },
      biggestBlock: {
        type: 'string',
        description: '学习者当前最大的卡点、痛点或困惑（可选）。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          courseId: { type: 'string', required: true, description: '生成的安全课程 slug 标识。' },
          profilePath: { type: 'string', required: true, description: 'diagnosis.json 的工作区相对路径。' },
        },
      },
      render: (args, value) => [
        {
          type: 'text',
          text: [
            `学习者诊断已完成并激活学习模式：`,
            `- 课程 ID (courseId): ${value.courseId}`,
            `- 学习主题: ${args.topic}`,
            `- 当前水平: ${args.currentLevel} | 每日投入: ${args.dailyMinutes} 分钟 | 风格偏好: ${args.preferredStyle}`,
            `- 画像文件: ${value.profilePath}`,
            `下一步：请根据以上画像粒度，调用 edu_plan 为 "${value.courseId}" 生成无环 DAG 学习路线。`,
          ].join('\n'),
        },
      ],
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()

      if (!Number.isFinite(args.dailyMinutes) || args.dailyMinutes <= 0) {
        throw new EduDomainError('dailyMinutes 必须为大于 0 的有限数字。', 'EDU_INVALID_IDENTIFIER')
      }
      if (args.deadline !== null && !ISO_DATE_PATTERN.test(args.deadline.trim())) {
        throw new EduDomainError(
          `deadline "${args.deadline}" 不是合法的 ISO 日期格式（示例：2026-12-31），或传 null。`,
          'EDU_INVALID_IDENTIFIER',
        )
      }

      /** Calling agent's live session, if available. */
      const session = exec.agent?.session
      /** Deterministic safe course slug derived from `args.topic`. */
      const courseId = slugifyTopic(args.topic)

      /** Structured learner diagnosis payload persisted to disk. */
      const profile: DiagnosisProfile = {
        courseId,
        topic: args.topic.trim(),
        currentLevel: args.currentLevel,
        dailyMinutes: args.dailyMinutes,
        deadline: args.deadline === null ? null : args.deadline.trim(),
        goal: args.goal.trim(),
        preferredStyle: args.preferredStyle,
        ...(args.biggestBlock && args.biggestBlock.trim().length > 0
          ? { biggestBlock: args.biggestBlock.trim() }
          : {}),
        updatedAt: new Date().toISOString(),
      }

      /** Workspace-relative path of the saved diagnosis file. */
      const profilePath = await saveDiagnosisProfile(ctx, session, config, profile, exec.signal)

      // Persist session-level learning mode state into the append-only session log (last-one-wins).
      writeEduModeState(session, { active: true, courseId })

      return { courseId, profilePath }
    },
  })
}
