/**
 * Session-level learning state persistence using DSH session log custom events (`edu/mode`).
 * Uses last-one-wins fold semantics so state seamlessly survives session resume and fork.
 * @module session-state
 */

import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { EduModeState } from './types.ts'

/** Custom session event type key for learning-mode state transitions. */
export const EDU_MODE_EVENT_TYPE = 'edu/mode' as const

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /**
     * Log-only learning mode state record (not a surface event, never enters LLM transcript).
     * Folded with last-one-wins semantics on resume and fork.
     */
    'edu/mode': {
      /** Whether learning-coach mode is currently active in this session. */
      active: boolean
      /** Active course slug (`<course-slug>`), or `null` when cleared. */
      courseId: string | null
    }
  }
}

/** Default state when a session log contains no `edu/mode` events yet. */
export const INITIAL_EDU_MODE_STATE: Readonly<EduModeState> = Object.freeze({
  active: false,
  courseId: null,
})

/**
 * Type guard verifying whether an arbitrary payload matches the `edu/mode` event shape.
 * @param data - Candidate event payload read from a live or replayed session log.
 * @returns `true` if `data` is a valid `{ active: boolean; courseId: string | null }` object.
 */
function isEduModePayload(data: unknown): data is EduModeState {
  if (typeof data !== 'object' || data === null) {
    return false
  }
  /** Candidate record view for field inspection. */
  const record = data as Record<string, unknown>
  return typeof record.active === 'boolean'
    && (record.courseId === null || typeof record.courseId === 'string')
}

/**
 * Pure fold over an ordered sequence of session events returning the latest `edu/mode` state.
 * Implements last-one-wins semantics for deterministic replay on resume and fork.
 * @param events - Ordered session event log (including inherited fork prefix if any).
 * @returns Folded learning mode state.
 */
export function foldEduModeEvents(events: readonly SessionEvent[]): EduModeState {
  /** Running folded state updated whenever an `edu/mode` event is observed. */
  let current: EduModeState = INITIAL_EDU_MODE_STATE
  for (const event of events) {
    if (event.type === EDU_MODE_EVENT_TYPE && isEduModePayload(event.data)) {
      current = {
        active: event.data.active,
        courseId: event.data.courseId,
      }
    }
  }
  return current
}

/**
 * Fold the current `edu/mode` state directly from a live or restored `Session` instance.
 * @param session - Live DSH session whose log (including seed/fork prefix) is folded.
 * @returns Latest `{ active, courseId }` state, or inactive default when absent.
 */
export function readEduModeState(session: Session | undefined): EduModeState {
  if (!session) {
    return INITIAL_EDU_MODE_STATE
  }
  /** Full immutable snapshot of the session's event log, including resumed/forked prefix. */
  const events = session.snapshotEvents()
  return foldEduModeEvents(events)
}

/**
 * Append a new `edu/mode` event to the session log (last-one-wins write path).
 * Safe no-op when invoked outside a session-backed context (e.g. standalone unit invocation).
 * @param session - Target live session, if present.
 * @param state - Next learning mode state to commit into the append-only session log.
 */
export function writeEduModeState(session: Session | undefined, state: EduModeState): void {
  if (!session) {
    return
  }
  session.append(EDU_MODE_EVENT_TYPE, {
    active: state.active,
    courseId: state.courseId,
  })
}
