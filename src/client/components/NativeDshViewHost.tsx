import { useEffect, type ReactNode } from 'react'
import { t, type UiLabelKey } from '../i18n.ts'
import {
  activateNativeConversationView,
  getRegisteredConversationViewIds,
} from '../services/dsh-bridge.ts'
import type {
  DshConversationSnapshot,
  DshRenderFactorySlot,
  DshSessionSnapshot,
  DshSessionSummary,
  NativeDshViewId,
} from '../types.ts'

// Stable local factory view components avoiding unmount/remount across renders.
const NATIVE_VIEW_SLOT_COMPONENTS: Record<
  NativeDshViewId,
  (props: Record<string, unknown>) => ReactNode
> = {
  chat: (props) => {
    const renderSlot = props.renderSlot as ((key: string, owner: Record<string, unknown>) => ReactNode) | undefined
    return renderSlot ? renderSlot('conversation.session', { view: 'chat' }) : null
  },
  trajectory: (props) => {
    const renderSlot = props.renderSlot as ((key: string, owner: Record<string, unknown>) => ReactNode) | undefined
    return renderSlot ? renderSlot('conversation.session', { view: 'trajectory' }) : null
  },
  context: (props) => {
    const renderSlot = props.renderSlot as ((key: string, owner: Record<string, unknown>) => ReactNode) | undefined
    return renderSlot ? renderSlot('conversation.session', { view: 'context' }) : null
  },
  fleet: (props) => {
    const renderSlot = props.renderSlot as ((key: string, owner: Record<string, unknown>) => ReactNode) | undefined
    return renderSlot ? renderSlot('conversation.session', { view: 'fleet' }) : null
  },
}

// Mapping from native DSH conversation view IDs to i18n UI label keys.
const NATIVE_VIEW_LABEL_KEYS: Record<NativeDshViewId, UiLabelKey> = {
  chat: 'nativeViewChat',
  trajectory: 'nativeViewTrajectory',
  context: 'nativeViewContext',
  fleet: 'nativeViewFleet',
}

// Props accepted by the NativeDshViewHost component.
export interface NativeDshViewHostProps {
  // Active DSH session ID.
  readonly sessionId: string | undefined
  // Selected original DSH view tab ('chat' | 'trajectory' | 'context' | 'fleet').
  readonly viewId: NativeDshViewId
  // Scoped session snapshot from DSH useSession().
  readonly session: DshSessionSnapshot | undefined
  // Catalog session summary from DSH useSessions().
  readonly summary: DshSessionSummary | undefined
  // Assembled conversation snapshot from DSH useConversation().
  readonly conversation: DshConversationSnapshot | undefined
  // DSH factory renderer exposing reusable `conversation.content`.
  readonly renderFactorySlot?: DshRenderFactorySlot
  // Callback prompting workspace selection when no session is connected.
  readonly onRequestSelectWorkspace?: () => void
}

// Hosts an original DSH conversation view (chat/trajectory/context/fleet) alongside the native DSH bottom composer.
export function NativeDshViewHost({
  sessionId,
  viewId,
  session,
  summary,
  conversation,
  renderFactorySlot,
  onRequestSelectWorkspace,
}: NativeDshViewHostProps): ReactNode {
  // Localized display label for the currently selected native DSH view.
  const viewLabel = t(NATIVE_VIEW_LABEL_KEYS[viewId])

  // Activate the requested target view in DSH's conversation assembler whenever session or tab changes.
  useEffect(() => {
    if (!sessionId) return
    activateNativeConversationView(sessionId, viewId)
  }, [sessionId, viewId])

  if (!sessionId) {
    return (
      <div className="lc-native-fallback">
        <p style={{ margin: 0, fontSize: '14px', color: 'var(--lc-ink-primary)', fontWeight: 500 }}>
          No active session connected
        </p>
        <p style={{ margin: 0, fontSize: '13px' }}>
          Select a workspace in the top-right corner to open the "{viewLabel}" view.
        </p>
        {onRequestSelectWorkspace && (
          <button type="button" className="lc-small-btn is-primary" onClick={onRequestSelectWorkspace}>
            {t('selectWorkspace')}
          </button>
        )}
      </div>
    )
  }

  // Check whether the requested view tab is currently registered in DSH's `conversation.view` slot.
  const registeredViews = getRegisteredConversationViewIds()
  if (registeredViews.size > 0 && !registeredViews.has(viewId)) {
    return (
      <div className="lc-native-fallback">
        <p style={{ margin: 0, fontSize: '14px', color: 'var(--lc-ink-primary)', fontWeight: 500 }}>
          "{viewLabel}" view is currently unavailable
        </p>
        <p style={{ margin: 0, fontSize: '13px', maxWidth: '420px' }}>
          Verify that the corresponding DSH view plugin is enabled (e.g., dsh-context provides Context and Fleet views), or switch to another view.
        </p>
      </div>
    )
  }

  // Compute the conversation lifecycle phase matching DSH's native ConversationMainPanel convention.
  const hasActiveTargets = (conversation?.activeTargets?.size ?? 0) > 0
  const shellPhase = !session
    ? 'blank'
    : (hasActiveTargets || (!session.blank && !session.awaitingFirstTurn) || session.running)
      ? 'active'
      : session.promptAttempted
        ? 'engaging'
        : 'blank'
  const settling = shellPhase === 'blank' && session?.openState === 'loading' && summary?.blank !== true
  const hero = shellPhase === 'blank' && (session?.openState === 'open' || summary?.blank === true)
  const phase = settling ? 'settling' : hero ? 'hero' : 'active'

  // Render DSH's reusable `conversation.content` factory with the selected view and full native bottom InputBar.
  const content = renderFactorySlot?.(
    'conversation.content',
    { variant: 'embedded', phase, hero },
    {
      slots: { views: NATIVE_VIEW_SLOT_COMPONENTS[viewId] },
      fallback: (
        <div className="lc-native-fallback">
          Unable to load the native DSH "{viewLabel}" view container.
        </div>
      ),
    },
  )

  return <div className="lc-native-host">{content}</div>
}
