/**
 * Tool 2: `edu_plan` — Syllabus DAG planning tool.
 * Validates module prerequisite dependencies as an acyclic DAG, writes `syllabus.md`
 * in `- [ ]` / `- [x]` checklist format, and formats readable cycle-conflict diagnostics.
 * @module tools/edu-plan
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { ResolvedLearningCoachConfig } from '../config.ts'
import { validateAndSortSyllabusDag } from '../dag.ts'
import { assertValidCourseId } from '../path-guard.ts'
import { writeEduModeState } from '../session-state.ts'
import { saveSyllabus } from '../storage.ts'

/**
 * Build the `edu_plan` DSH tool definition.
 * @param ctx - Cordis plugin context.
 * @param config - Resolved plugin configuration.
 * @returns Registry-ready `ToolDefinition` for `edu_plan`.
 */
export function createEduPlanTool(
  ctx: Context,
  config: ResolvedLearningCoachConfig,
): ToolDefinition {
  return defineTool({
    name: 'edu_plan',
    description:
      '在 learning-coach Skill 的【阶段 2：路线规划】调用。基于 edu_diagnose 的画像生成或更新分阶段学习大纲（syllabus.md）。所有模块的 prerequisites 必须构成有向无环图（DAG）；检测到依赖环时会拒绝落盘并提示具体冲突链路。',
    parameters: {
      courseId: {
        type: 'string',
        required: true,
        description: '课程 slug（由 edu_diagnose 返回）。',
      },
      modules: {
        type: 'array',
        required: true,
        description: '按依赖组织的学习模块列表，prerequisites 必须无环。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', required: true, description: '唯一模块 ID（如 m1-intro）。' },
            title: { type: 'string', required: true, description: '模块标题。' },
            goal: { type: 'string', required: true, description: '本模块要达成的核心掌握目标。' },
            estimatedMinutes: { type: 'number', required: true, description: '预计学习时长（分钟）。' },
            prerequisites: {
              type: 'array',
              required: true,
              description: '前置依赖模块 ID 列表（无前置传空数组 []）。',
              items: { type: 'string' },
            },
            selfTestCriteria: { type: 'string', required: true, description: '可验证的模块自测标准。' },
          },
        },
      },
      replace: {
        type: 'boolean',
        default: false,
        description: '是否整体替换已有大纲（默认 false，保留同名模块的已完成 [x] 勾选状态）。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          syllabusPath: { type: 'string', required: true, description: 'syllabus.md 的工作区相对路径。' },
          moduleCount: { type: 'integer', required: true, description: '已写入的模块总数。' },
        },
      },
      render: (args, value) => [
        {
          type: 'text',
          text: [
            `学习路线大纲已生成并校验为合法 DAG：`,
            `- 课程 ID: ${args.courseId}`,
            `- 模块数量: ${value.moduleCount}`,
            `- 大纲路径: ${value.syllabusPath}`,
            `下一步：请调用 edu_progress 确认首个待学模块，然后按费曼教学协议开始讲解并调用 edu_teach。`,
          ].join('\n'),
        },
      ],
    },
    finalizeContent(_exec, result) {
      // Enhance model-facing error feedback with structured guidance when a DAG cycle occurs.
      if (result.isError && result.error.info?.code === 'EDU_DAG_CYCLE') {
        return [
          {
            type: 'text',
            text: `【依赖环冲突】${result.error.message}`,
          },
        ]
      }
      return undefined
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()

      /** Validated course identifier. */
      const courseId = assertValidCourseId(args.courseId)
      /** Calling session handle, if present. */
      const session = exec.agent?.session
      /** Topologically sorted modules after strict DAG & cycle verification. */
      const sortedModules = validateAndSortSyllabusDag(args.modules)
      /** Explicit replace flag defaulting to `false`. */
      const shouldReplace = args.replace ?? false

      /** Saved path and module count returned by storage layer. */
      const result = await saveSyllabus(
        ctx,
        session,
        config,
        courseId,
        sortedModules,
        shouldReplace,
        exec.signal,
      )

      // Keep session learning mode pointed at this course.
      writeEduModeState(session, { active: true, courseId })

      return {
        syllabusPath: result.syllabusPath,
        moduleCount: result.moduleCount,
      }
    },
  })
}
