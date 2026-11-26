/**
 * Lightweight DSH Web Client UI plugin registering `tool.call.toolview` cards
 * for `edu_teach` ("教学内容已落盘") and `edu_quiz` ("测验完成 X/Y").
 * Purely optional: headless / CLI runtimes omit this entry and rely on tool `output.render`.
 * @module client/index
 */

import type { CSSProperties, ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'

/** Cordis plugin name for the Web Client UI extension. */
export const name = 'dsh-plugin-learning-coach-client'

/** Required client services for keyed toolview slot injection. */
export const inject = ['slots'] as const

/** Shared minimal inline card container style so the component requires zero external CSS assets. */
const CARD_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '10px',
  padding: '8px 12px',
  borderRadius: '8px',
  border: '1px solid var(--dsh-border, rgba(128, 128, 128, 0.25))',
  background: 'var(--dsh-surface, rgba(128, 128, 128, 0.06))',
  fontSize: '13px',
  lineHeight: 1.4,
}

/** Inline button style for opening persisted Markdown artifacts in the editor. */
const LINK_BUTTON_STYLE: CSSProperties = {
  cursor: 'pointer',
  border: '1px solid currentColor',
  borderRadius: '6px',
  background: 'transparent',
  color: 'inherit',
  padding: '2px 8px',
  fontSize: '12px',
}

/**
 * Safely extract a plain key-value record from an unknown tool metadata value.
 * @param value - Unknown wire `meta` field on a settled `ToolResultNode`.
 * @returns Plain object record, or `null` when unavailable.
 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/**
 * Safely extract the durable `meta` object from a `ToolCallViewProps` block when settled.
 * @param props - Keyed `tool.call.toolview` slot props.
 * @returns Metadata object from `output.presentationMeta`, or `null` while pending.
 */
function readResultMeta(props: ToolCallViewProps): Record<string, unknown> | null {
  if (props.phase !== 'result') {
    return null
  }
  /** Settled block inspected defensively for `meta`. */
  const blockRecord = asRecord(props.block)
  return asRecord(blockRecord?.meta)
}

/**
 * Lightweight inline card rendered for `edu_teach` tool calls in the conversation stream.
 * Displays "教学内容已落盘" on completion with a direct jump action to `notes.md`.
 * @param props - Runtime `tool.call.toolview` slot props supplied by `dsh-client-ui-tool`.
 * @returns React element representing the teaching persistence status card.
 */
export function EduTeachToolView(props: ToolCallViewProps): ReactNode {
  /** Durable presentation metadata projected by `edu_teach`. */
  const meta = readResultMeta(props)
  /** Module identifier from settled metadata, if present. */
  const moduleId = typeof meta?.moduleId === 'string' ? meta.moduleId : ''
  /** Persisted `notes.md` relative path for click-to-open navigation. */
  const notePath = typeof meta?.notePath === 'string' ? meta.notePath : ''
  /** Count of persisted teaching sections. */
  const sectionCount = typeof meta?.sectionCount === 'number' ? meta.sectionCount : null

  if (props.phase !== 'result') {
    return (
      <div style={CARD_STYLE} data-tool="edu_teach" data-phase={props.phase}>
        <span>正在整理并落盘教学内容…</span>
      </div>
    )
  }

  return (
    <div style={CARD_STYLE} data-tool="edu_teach" data-phase="result">
      <div>
        <strong>教学内容已落盘</strong>
        {moduleId ? <span> · 模块 {moduleId}</span> : null}
        {sectionCount !== null ? <span>（{sectionCount} 节）</span> : null}
      </div>
      {notePath ? (
        <button
          type="button"
          style={LINK_BUTTON_STYLE}
          onClick={() => props.openFile(notePath)}
        >
          打开 {notePath}
        </button>
      ) : null}
    </div>
  )
}

/**
 * Lightweight inline card rendered for `edu_quiz` tool calls in the conversation stream.
 * Displays "测验完成 X/Y" along with pass/reteach badge and optional link to `quizzes.md`.
 * @param props - Runtime `tool.call.toolview` slot props supplied by `dsh-client-ui-tool`.
 * @returns React element representing the quiz completion status card.
 */
export function EduQuizToolView(props: ToolCallViewProps): ReactNode {
  /** Durable presentation metadata projected by `edu_quiz`. */
  const meta = readResultMeta(props)
  /** Number of correct answers. */
  const correctCount = typeof meta?.correctCount === 'number' ? meta.correctCount : 0
  /** Total number of quiz questions. */
  const totalCount = typeof meta?.totalCount === 'number' ? meta.totalCount : 0
  /** Next pedagogical branch (`advance` or `reteach`). */
  const nextAction = typeof meta?.nextAction === 'string' ? meta.nextAction : ''
  /** Grading lifecycle status (`graded` or `awaiting_answers`). */
  const status = typeof meta?.status === 'string' ? meta.status : ''
  /** Persisted `quizzes.md` path when graded. */
  const quizPath = typeof meta?.quizPath === 'string' ? meta.quizPath : ''

  if (props.phase !== 'result') {
    return (
      <div style={CARD_STYLE} data-tool="edu_quiz" data-phase={props.phase}>
        <span>正在进行模块测验…</span>
      </div>
    )
  }

  if (status === 'awaiting_answers') {
    return (
      <div style={CARD_STYLE} data-tool="edu_quiz" data-phase="result">
        <span>已切换为对话测验模式（共 {totalCount} 题），等待作答</span>
      </div>
    )
  }

  /** Badge text indicating whether the learner advances or enters reteach. */
  const badge = nextAction === 'advance' ? '已达标 · 可进阶' : '未达标 · 需复讲'

  return (
    <div style={CARD_STYLE} data-tool="edu_quiz" data-phase="result">
      <div>
        <strong>测验完成 {correctCount}/{totalCount}</strong>
        <span> · {badge}</span>
      </div>
      {quizPath ? (
        <button
          type="button"
          style={LINK_BUTTON_STYLE}
          onClick={() => props.openFile(quizPath)}
        >
          查看测验记录
        </button>
      ) : null}
    </div>
  )
}

/**
 * Slot service subset needed by this lightweight UI extension.
 * Matches `@deepseek-ai/dsh-client-ui-slots` `SlotRegistry.inject` and `SlotRegistry.register`.
 */
interface ClientSlotService {
  /** Subscribe to a slot declaration lifetime and run `setup` while declared. */
  inject(slotName: 'tool.call.toolview', setup: () => (() => void) | void): () => void
  /** Register a keyed React component into `tool.call.toolview`. */
  register(
    options: { name: 'tool.call.toolview'; key: string },
    component: (props: ToolCallViewProps) => ReactNode,
  ): () => void
}

/**
 * Mount the `edu_teach` and `edu_quiz` keyed toolview cards into `tool.call.toolview`.
 * @param ctx - DSH Web Client Cordis context with `slots` service injected.
 */
export function apply(ctx: Context): void {
  /** Client slot registry injected by DSH Web UI. */
  const slots = (ctx as unknown as { slots?: ClientSlotService }).slots
  if (!slots) {
    return
  }

  slots.inject('tool.call.toolview', () => {
    /** Disposer for the `edu_teach` keyed card registration. */
    const disposeTeach = slots.register(
      { name: 'tool.call.toolview', key: 'edu_teach' },
      EduTeachToolView,
    )
    /** Disposer for the `edu_quiz` keyed card registration. */
    const disposeQuiz = slots.register(
      { name: 'tool.call.toolview', key: 'edu_quiz' },
      EduQuizToolView,
    )
    return () => {
      disposeQuiz()
      disposeTeach()
    }
  })
}
