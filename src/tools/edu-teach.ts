/**
 * Tool 3: `edu_teach` — Structured teaching content persistence & UI card intent tool.
 * The model authors Feynman-protocol content following `learning-coach/SKILL.md` and
 * calls `edu_teach` to persist it into `notes.md` and emit pure UI card render intents.
 * @module tools/edu-teach
 */

import type { Context } from '@deepseek-ai/cordis'
import {
  defineTool,
  type FileLocation,
  type GenericCallView,
  type GenericResultView,
  type ToolDefinition,
} from '@deepseek-ai/dsh-tools'
import type { ResolvedLearningCoachConfig } from '../config.ts'
import { assertValidCourseId, assertValidModuleId, buildPureNotePathPreview } from '../path-guard.ts'
import { saveTeachContent } from '../storage.ts'

/**
 * Extended generic result view carrying optional file `locations` for UIs that support
 * jump-to-file links on completed cards as well as pending cards.
 */
interface GenericResultViewWithLocations extends GenericResultView {
  /** Target file locations associated with the completed tool execution. */
  locations?: FileLocation[]
}

/**
 * Extract the persisted `notePath` from durable `result.meta` if present.
 * Pure helper with zero I/O or session state access.
 * @param meta - Optional `ToolResult.meta` persisted by `output.presentationMeta`.
 * @returns Validated `notePath` string, or `undefined` when unavailable.
 */
function extractNotePathFromMeta(meta: unknown): string | undefined {
  if (typeof meta !== 'object' || meta === null) {
    return undefined
  }
  /** Record view of durable presentation metadata. */
  const record = meta as Record<string, unknown>
  return typeof record.notePath === 'string' && record.notePath.length > 0
    ? record.notePath
    : undefined
}

/**
 * Build the `edu_teach` DSH tool definition.
 * @param ctx - Cordis plugin context.
 * @param config - Resolved plugin configuration.
 * @returns Registry-ready `ToolDefinition` for `edu_teach`.
 */
export function createEduTeachTool(
  ctx: Context,
  config: ResolvedLearningCoachConfig,
): ToolDefinition {
  return defineTool({
    name: 'edu_teach',
    description:
      '在 learning-coach Skill 的【阶段 3：费曼式教学】调用。模型必须先按“为什么重要 → 直觉/类比 → 精确定义 → 推导 → 完整实例 → 常见误解 → 知识连接”生成教学内容，再调用本工具将结构化教学内容落盘至 notes.md 对应模块节。sources 中仅允许填入经 web_search/web_fetch 实际核实的权威来源 URL，严禁编造。',
    parameters: {
      courseId: {
        type: 'string',
        required: true,
        description: '课程 slug。',
      },
      moduleId: {
        type: 'string',
        required: true,
        description: '当前讲解的模块 ID。',
      },
      content: {
        type: 'object',
        required: true,
        additionalProperties: false,
        description: '按费曼协议组织的结构化教学内容。',
        properties: {
          sections: {
            type: 'array',
            required: true,
            description: '有序教学内容分节列表。',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                type: {
                  type: 'string',
                  enum: ['prose', 'code', 'mermaid', 'analogy'],
                  required: true,
                  description: '分节类型：正文、代码、Mermaid 图解或直觉类比。',
                },
                body: {
                  type: 'string',
                  required: true,
                  description: '该分节的 Markdown/代码/Mermaid 内容。',
                },
              },
            },
          },
          keyTakeaways: {
            type: 'array',
            required: true,
            description: '本模块核心要点列表。',
            items: { type: 'string' },
          },
          misconceptions: {
            type: 'array',
            required: true,
            description: '本模块常见误解及纠偏列表。',
            items: { type: 'string' },
          },
          sources: {
            type: 'array',
            required: true,
            description: '经 web_search/web_fetch 核实的权威参考来源。',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                title: { type: 'string', required: true, description: '来源标题。' },
                url: { type: 'string', required: true, description: '真实可访问的权威 URL。' },
              },
            },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          moduleId: { type: 'string', required: true, description: '已落盘的模块 ID。' },
          notePath: { type: 'string', required: true, description: 'notes.md 的工作区相对路径。' },
          sectionCount: { type: 'integer', required: true, description: '写入的教学分节数量。' },
        },
      },
      render: (_args, value) => [
        {
          type: 'text',
          text: [
            `教学内容已落盘：`,
            `- 模块 ID: ${value.moduleId}`,
            `- 分节数量: ${value.sectionCount}`,
            `- 文件路径: ${value.notePath}`,
            `下一步：请向学习者呈现讲解内容；讲解结束后立即调用 edu_notes 沉淀课堂笔记，再调用 edu_quiz 进行模块测验。`,
          ].join('\n'),
        },
      ],
      presentationMeta: (args, value) => ({
        courseId: args.courseId,
        moduleId: value.moduleId,
        notePath: value.notePath,
        sectionCount: value.sectionCount,
      }),
    },
    presentCall(args): GenericCallView {
      /** Pure preview path computed strictly from static config and call args. */
      const previewPath = buildPureNotePathPreview(config.notesDir, args.courseId)
      return {
        card: 'generic',
        kind: 'edit',
        title: `正在写入模块教学内容：${args.moduleId}`,
        ...(previewPath ? { locations: [{ path: previewPath }] } : {}),
      }
    },
    presentResult(args, result): GenericResultView {
      /** Purely derived path from durable result metadata or deterministic arg preview. */
      const notePath = extractNotePathFromMeta(result.meta)
        ?? buildPureNotePathPreview(config.notesDir, args.courseId)

      if (result.isError) {
        return {
          card: 'generic',
          title: `教学内容落盘失败（${args.moduleId}）`,
          content: result.content,
        }
      }

      /** Completed generic card view with jump-to-file location for `notes.md`. */
      const view: GenericResultViewWithLocations = {
        card: 'generic',
        title: '教学内容已落盘',
        content: [
          {
            type: 'text',
            text: `模块 ${args.moduleId} 共写入 ${args.content.sections.length} 个教学分节 → ${notePath ?? 'notes.md'}`,
          },
        ],
        ...(notePath ? { locations: [{ path: notePath }] } : {}),
      }
      return view
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()

      /** Validated course slug. */
      const courseId = assertValidCourseId(args.courseId)
      /** Validated module identifier. */
      const moduleId = assertValidModuleId(args.moduleId)
      /** Calling live session, if any. */
      const session = exec.agent?.session

      /** Workspace-relative path where `notes.md` was updated. */
      const notePath = await saveTeachContent(
        ctx,
        session,
        config,
        courseId,
        moduleId,
        args.content,
        exec.signal,
      )

      return {
        moduleId,
        notePath,
        sectionCount: args.content.sections.length,
      }
    },
  })
}
