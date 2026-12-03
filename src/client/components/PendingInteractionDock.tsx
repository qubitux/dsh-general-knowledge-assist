import { useState, type ReactNode } from 'react'
import { t } from '../i18n.ts'
import type {
  DshPendingApproval,
  DshPendingInteraction,
  DshPendingQuestion,
  DshRenderFactorySlot,
} from '../types.ts'

// Props accepted by the PendingInteractionDock component.
export interface PendingInteractionDockProps {
  // Active pending approval or user-question interaction from DSH session status.
  readonly pendingInteraction: DshPendingInteraction | undefined
  // Optional DSH factory renderer allowing reuse of native `conversation.approval.card`.
  readonly renderFactorySlot?: DshRenderFactorySlot
}

// Interactive question/plan-review card wired directly to DSH's PendingQuestion channel.
function QuestionInteractionCard({ question }: { readonly question: DshPendingQuestion }): ReactNode {
  // Selected option labels keyed by question ID.
  const [selections, setSelections] = useState<Record<string, string[]>>({})
  // Free-text responses keyed by question ID.
  const [freeText, setFreeText] = useState<Record<string, string>>({})
  // Whether submission is currently in flight.
  const [submitting, setSubmitting] = useState(false)
  // Submission error feedback, if any.
  const [errorText, setErrorText] = useState<string | null>(null)

  // Toggles an option choice for one question item respecting single vs multi-select semantics.
  const toggleOption = (qId: string, label: string, multiSelect: boolean): void => {
    question.engage?.()
    setSelections((prev) => {
      const current = prev[qId] ?? []
      if (!multiSelect) {
        return { ...prev, [qId]: [label] }
      }
      const exists = current.includes(label)
      return {
        ...prev,
        [qId]: exists ? current.filter(item => item !== label) : [...current, label],
      }
    })
  }

  // Submits all collected answers back through DSH's native PendingQuestion.answer() channel.
  const handleSubmit = async (): Promise<void> => {
    setSubmitting(true)
    setErrorText(null)
    try {
      const answers = question.questions.map(item => ({
        id: item.id,
        ...(selections[item.id]?.length ? { selected: selections[item.id] } : {}),
        ...(freeText[item.id]?.trim() ? { text: freeText[item.id]!.trim() } : {}),
      }))
      await question.answer({ answers })
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : String(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="lc-question-card" role="dialog" aria-label={t('awaitingConfirmationAria')}>
      {question.questions.map((item) => {
        // Currently picked labels for this question item.
        const picked = selections[item.id] ?? []
        return (
          <div key={item.id} style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div className="lc-question-title">{item.question}</div>
            {item.options && item.options.length > 0 && (
              <div className="lc-question-options">
                {item.options.map((opt) => {
                  const isPicked = picked.includes(opt.label)
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      className={`lc-question-option${isPicked ? ' is-picked' : ''}`}
                      onClick={() => toggleOption(item.id, opt.label, item.multiSelect === true)}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            )}
            <input
              type="text"
              className="lc-text-input"
              style={{ fontFamily: 'inherit' }}
              value={freeText[item.id] ?? ''}
              placeholder="Add extra notes or type your answer directly..."
              onChange={(e) => {
                question.engage?.()
                setFreeText(prev => ({ ...prev, [item.id]: e.target.value }))
              }}
            />
          </div>
        )
      })}
      {errorText && <div className="lc-composer-error">{errorText}</div>}
      <div className="lc-question-actions">
        <button
          type="button"
          className="lc-small-btn"
          disabled={submitting}
          onClick={() => void question.dismiss()}
        >
          {t('cancel')}
        </button>
        <button
          type="button"
          className="lc-small-btn is-primary"
          disabled={submitting}
          onClick={() => void handleSubmit()}
        >
          {submitting ? t('submitting') : t('confirmSubmit')}
        </button>
      </div>
    </div>
  )
}

// Fallback manual approval card rendered only if DSH's native `conversation.approval.card` factory is unavailable.
function FallbackApprovalCard({ approval }: { readonly approval: DshPendingApproval }): ReactNode {
  // Localized reason text preferring Chinese then English then raw reason.
  const title = approval.displayReason?.en
    || approval.displayReason?.zh
    || approval.reason
    || `Tool ${approval.toolName} requests execution permission.`
  // In-flight decision guard preventing double submission.
  const [busy, setBusy] = useState(false)

  // Sends the selected approval decision back to DSH's host waterfall.
  const decide = async (outcome: 'allowed-once' | 'rejected'): Promise<void> => {
    if (!approval.answerable) return
    setBusy(true)
    try {
      await approval.answer(outcome)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="lc-question-card" role="alertdialog" aria-label={t('awaitingApprovalAria')}>
      <div className="lc-question-title">{title}</div>
      <div className="lc-question-actions">
        <button type="button" className="lc-small-btn" disabled={busy} onClick={() => void decide('rejected')}>
          {t('deny')}
        </button>
        <button
          type="button"
          className="lc-small-btn is-primary"
          disabled={busy}
          onClick={() => void decide('allowed-once')}
        >
          {t('allowOnce')}
        </button>
      </div>
    </div>
  )
}

// Renders DSH's native approval or user-question interaction dock directly above the LLM dialog bar.
export function PendingInteractionDock({
  pendingInteraction,
  renderFactorySlot,
}: PendingInteractionDockProps): ReactNode {
  if (!pendingInteraction) return null

  if (pendingInteraction.kind === 'approval') {
    // Localized title forwarded to DSH's shared `conversation.approval.card` factory.
    const title = pendingInteraction.displayReason?.en
      || pendingInteraction.displayReason?.zh
      || pendingInteraction.reason
      || `Tool ${pendingInteraction.toolName} requests elevated execution permission.`
    // Native DSH approval card with built-in detail preview and standard buttons.
    const nativeCard = renderFactorySlot?.(
      'conversation.approval.card',
      {
        requestKey: pendingInteraction.key,
        title,
        ...(pendingInteraction.callId ? { callId: pendingInteraction.callId } : {}),
        canAnswer: () => pendingInteraction.answerable,
        onAllow: () => pendingInteraction.answer('allowed-once'),
        onReject: () => pendingInteraction.answer('rejected'),
      },
      { fallback: <FallbackApprovalCard approval={pendingInteraction} /> },
    )
    return (
      <div className="lc-interaction-dock" data-pending-kind="approval">
        {nativeCard ?? <FallbackApprovalCard approval={pendingInteraction} />}
      </div>
    )
  }

  return (
    <div className="lc-interaction-dock" data-pending-kind={pendingInteraction.kind}>
      <QuestionInteractionCard key={pendingInteraction.key} question={pendingInteraction} />
    </div>
  )
}
