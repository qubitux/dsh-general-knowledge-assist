/**
 * Tool 5: `edu_notes` — Structured post-lesson class notes writer with overwrite protection.
 * Rejects a second write for the same `moduleId` unless `replace: true` is explicitly passed.
 * @module tools/edu-notes
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ResolvedLearningCoachConfig } from '../config.ts'
import { assertValidCourseId, assertValidModuleId } from '../path-guard.ts'
import { saveClassNotes } from '../storage.ts'

/**
 * Build the `edu_notes` DSH tool definition.
 * @param ctx - Cordis plugin context.
 * @param config - Resolved plugin configuration.
 * @returns Registry-ready `ToolDefinition` for `edu_notes`.
 */
export function createEduNotesTool(
  ctx: Context,
  config: ResolvedLearningCoachConfig,
): ToolDefinition {
  return defineTool({
    name: 'edu_notes',
    description:
      '在 learning-coach Skill 的【阶段 4：课后课堂笔记】调用。每完成一个模块的讲解后必须立即调用本工具，将精炼讲解、关键要点、易错点与真实来源写入 notes.md。同一模块的二次写入默认会被拒绝以防误覆盖，仅当显式传入 replace: true 时才允许覆写。',
    parameters: {
      courseId: {
        type: 'string',
        required: true,
        description: '课程 slug。',
      },
      moduleId: {
        type: 'string',
        required: true,
        description: '对应模块 ID。',
      },
      body: {
        type: 'string',
        required: true,
        description: '结构化课堂笔记正文（Markdown）。',
      },
      keyPoints: {
        type: 'array',
        required: true,
        description: '核心知识点提炼列表。',
        items: { type: 'string' },
      },
      pitfalls: {
        type: 'array',
        required: true,
        description: '易错点与常见陷阱列表。',
        items: { type: 'string' },
      },
      sources: {
        type: 'array',
        required: true,
        description: '经核实的权威参考来源列表。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string', required: true, description: '来源标题。' },
            url: { type: 'string', required: true, description: '真实参考 URL。' },
          },
        },
      },
      replace: {
        type: 'boolean',
        default: false,
        description: '是否允许覆写同一模块已有课堂笔记（默认 false，重复写入会报错）。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          moduleId: { type: 'string', required: true, description: '已记录笔记的模块 ID。' },
          notePath: { type: 'string', required: true, description: 'notes.md 的工作区相对路径。' },
          replaced: { type: 'boolean', required: true, description: '本次写入是否覆盖了已有模块笔记。' },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: [
            `课堂笔记已${value.replaced ? '更新覆盖' : '写入'}：`,
            `- 模块 ID: ${value.moduleId}`,
            `- 文件路径: ${value.notePath}`,
            `下一步：若本模块尚未通过测验，请调用 edu_quiz 检验掌握情况。`,
          ].join('\n'),
        },
      ],
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()

      /** Validated course slug. */
      const courseId = assertValidCourseId(args.courseId)
      /** Validated module identifier. */
      const moduleId = assertValidModuleId(args.moduleId)
      /** Calling live session, if any. */
      const session = exec.agent?.session

      /** Persisted note path and overwrite flag. */
      const saved = await saveClassNotes(
        ctx,
        session,
        config,
        {
          courseId,
          moduleId,
          body: args.body,
          keyPoints: args.keyPoints,
          pitfalls: args.pitfalls,
          sources: args.sources,
          replace: args.replace ?? false,
        },
        exec.signal,
      )

      return {
        moduleId,
        notePath: saved.notePath,
        replaced: saved.replaced,
      }
    },
  })
}
