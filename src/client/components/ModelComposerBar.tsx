import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  getModels,
  type ConfiguredModelSelection,
  type ConfiguredModelsResult,
} from '../../../utils/getModels.ts'
import { t } from '../i18n.ts'
import {
  cancelSessionTurn,
  getClientBridgeContext,
  sendPromptToSession,
  subscribeLearningCoachReenter,
  subscribeModelConfigUpdates,
  syncSessionModel,
} from '../services/dsh-bridge.ts'
import type { DshPendingInteraction, DshRenderFactorySlot } from '../types.ts'
import { CheckIcon, ChevronDownIcon, SendIcon } from '../utils/icons.tsx'
import { PendingInteractionDock } from './PendingInteractionDock.tsx'

// Hover-leave grace delay (ms) preventing flicker when the pointer grazes the rounded island rim.
const HOVER_LEAVE_DELAY_MS = 140

// Props accepted by the floating Dynamic Island LLM composer mounted over Excalidraw and Text views.
export interface ModelComposerBarProps {
  // Active DSH session ID receiving submitted prompts.
  readonly sessionId: string | undefined
  // Whether the model is currently thinking or executing tool operations.
  readonly sessionRunning: boolean
  // Latest session-level prompt or agent error string, if any.
  readonly sessionError?: string | null
  // Pending manual approval or user-question interaction rendered directly above the island capsule.
  readonly pendingInteraction: DshPendingInteraction | undefined
  // DSH factory renderer forwarded to PendingInteractionDock for native approval cards.
  readonly renderFactorySlot?: DshRenderFactorySlot
  // Input placeholder tailored to the host view (Excalidraw vs Text).
  readonly placeholder: string
  // Optional view-specific system prompt prepended to outgoing prompts sent from this dialog.
  readonly systemPrompt?: string
  // Whether to inherit the user's last-selected LLM across all conversations and workspaces (default: true).
  readonly inheritLastModel?: boolean
  // Optional epoch-ms deadline until which the island stays revealed on first entry into the view.
  readonly initialRevealUntil?: number | null
  // Optional prompt prefix/context builder injected when sending from a specific studio view.
  readonly formatOutgoingPrompt?: (rawText: string) => string
  // Callback inviting the user to choose a workspace when no session is connected yet.
  readonly onRequestSelectWorkspace?: () => void
}

// Composes the final outgoing prompt string by prepending the optional view-specific system prompt.
export function composeOutgoingPrompt(
  rawText: string,
  systemPrompt?: string,
  formatOutgoingPrompt?: (rawText: string) => string,
): string {
  // Trimmed user message text.
  const trimmed = rawText.trim()
  if (!trimmed) return ''
  // Formatted user message body after optional caller formatter.
  const body = formatOutgoingPrompt ? formatOutgoingPrompt(trimmed) : trimmed
  // Trimmed view-level system prompt instruction, if supplied.
  const normalizedSystemPrompt = typeof systemPrompt === 'string' ? systemPrompt.trim() : ''
  if (!normalizedSystemPrompt) return body
  return `[System Prompt]\n${normalizedSystemPrompt}\n\n[User Input]\n${body}`
}

// Floating Dynamic Island LLM composer with auto-hide, hover reveal, 5s first-load preview, view system prompt, and user-configured LLM picker.
export function ModelComposerBar({
  sessionId,
  sessionRunning,
  sessionError,
  pendingInteraction,
  renderFactorySlot,
  placeholder,
  systemPrompt,
  inheritLastModel = true,
  initialRevealUntil,
  formatOutgoingPrompt,
  onRequestSelectWorkspace,
}: ModelComposerBarProps): ReactNode {
  // Current user input draft text.
  const [draft, setDraft] = useState('')
  // Local sending state covering the brief admission round-trip before session.running flips true.
  const [submitting, setSubmitting] = useState(false)
  // Inline submission or model-switch failure feedback.
  const [sendError, setSendError] = useState<string | null>(null)
  // Whether the pointer is currently inside the centered Dynamic Island hover zone.
  const [hovered, setHovered] = useState(false)
  // Whether any interactive element inside the island currently holds keyboard focus.
  const [focused, setFocused] = useState(false)
  // Whether the upward-opening compact model switcher menu is expanded.
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  // Latest user-configured LLM catalog retrieved from `utils/getModels.ts`.
  const [configuredModels, setConfiguredModels] = useState<ConfiguredModelsResult>({
    defaultSelection: null,
    groups: [],
    models: [],
    source: 'empty',
  })
  // Whether `getModels()` is currently refreshing the user's configured model list.
  const [loadingModels, setLoadingModels] = useState(false)
  // Whether a user-triggered model switch RPC is currently in flight.
  const [switchingModel, setSwitchingModel] = useState(false)
  // Whether the 5-second first-load reveal window is still active.
  const [introVisible, setIntroVisible] = useState(() => (
    typeof initialRevealUntil === 'number' && initialRevealUntil > Date.now()
  ))
  // Textarea DOM ref used to auto-fit height smoothly.
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  // Model chip and menu wrapper ref used to dismiss the popup on outside clicks.
  const modelPickerRef = useRef<HTMLDivElement | null>(null)
  // Pending mouse-leave debounce timer handle.
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Calls `utils/getModels.ts` to fetch all user-configured LLMs and the global default selection.
  const loadConfiguredModels = useCallback(async (): Promise<ConfiguredModelsResult | null> => {
    setLoadingModels(true)
    try {
      const result = await getModels({ ctx: getClientBridgeContext() })
      if (result.source !== 'empty') {
        setConfiguredModels(result)
      }
      return result
    } catch {
      return null
    } finally {
      setLoadingModels(false)
    }
  }, [])

  // Synchronizes the first-load auto-hide countdown with the deadline timestamp passed by the workspace.
  useEffect(() => {
    if (typeof initialRevealUntil !== 'number') {
      setIntroVisible(false)
      return
    }
    // Remaining milliseconds before the initial first-load preview should hide.
    const remainingMs = initialRevealUntil - Date.now()
    if (remainingMs <= 0) {
      setIntroVisible(false)
      return
    }
    setIntroVisible(true)
    const timer = setTimeout(() => {
      setIntroVisible(false)
    }, remainingMs)
    return () => {
      clearTimeout(timer)
    }
  }, [initialRevealUntil])

  // Loads user-configured LLMs on mount/session change and refreshes on DSH settings or sidebar re-entry updates.
  useEffect(() => {
    void loadConfiguredModels()
    const unsubscribeModels = subscribeModelConfigUpdates(() => {
      void loadConfiguredModels()
    })
    const unsubscribeReenter = subscribeLearningCoachReenter(() => {
      void loadConfiguredModels()
    })
    return () => {
      unsubscribeModels()
      unsubscribeReenter()
    }
  }, [sessionId, loadConfiguredModels])

  // Syncs the bound DSH session to the inherited last-selected model whenever inheritance is enabled and idle.
  useEffect(() => {
    if (!inheritLastModel || !sessionId || sessionRunning || !configuredModels.defaultSelection) {
      return
    }
    // Ensure the default model is routable before syncing when the catalog is populated.
    if (
      configuredModels.models.length > 0
      && !configuredModels.models.some(
        item => item.provider === configuredModels.defaultSelection?.provider
          && item.model === configuredModels.defaultSelection?.model,
      )
    ) {
      return
    }
    void syncSessionModel(sessionId, configuredModels.defaultSelection)
  }, [
    inheritLastModel,
    sessionId,
    sessionRunning,
    configuredModels.defaultSelection?.provider,
    configuredModels.defaultSelection?.model,
    configuredModels.defaultSelection?.reasoningEffort,
    configuredModels.models,
  ])

  // Closes the model picker popup when clicking outside its trigger/menu subtree.
  useEffect(() => {
    if (!modelMenuOpen) return
    const handleOutsideClick = (event: MouseEvent): void => {
      if (modelPickerRef.current?.contains(event.target as Node)) return
      setModelMenuOpen(false)
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick)
    }
  }, [modelMenuOpen])

  // Cleans up any pending hover-leave timer on unmount.
  useEffect(() => () => {
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current)
    }
  }, [])

  // Effective selected model resolved from `getModels()` (defaulting to the global last-selected LLM or first configured model).
  const activeSelection: ConfiguredModelSelection | null = configuredModels.defaultSelection
    ?? (configuredModels.models[0]
      ? { provider: configuredModels.models[0].provider, model: configuredModels.models[0].model }
      : null)
  // Matching catalog entry for the active model to show readable names and reasoning efforts.
  const activeEntry = activeSelection
    ? configuredModels.models.find(
      item => item.provider === activeSelection.provider && item.model === activeSelection.model,
    )
    : undefined
  // Reasoning effort options supported by the currently active model.
  const activeEffortOptions = activeEntry?.reasoning?.efforts ?? []
  // Active reasoning effort ID highlighted in the chip and menu.
  const activeEffortId = activeSelection?.reasoningEffort ?? activeEntry?.reasoning?.defaultEffort
  // Human-readable reasoning effort label, if supported.
  const activeEffortLabel = activeEffortId
    ? (activeEffortOptions.find(level => level.id === activeEffortId)?.name ?? activeEffortId)
    : undefined
  // Display label rendered on the compact model chip inside the Dynamic Island.
  const activeModelName = activeEntry?.modelName ?? activeSelection?.model ?? null
  // Whether to display the compact model switcher footer inside the Dynamic Island.
  const showModelChip = Boolean(activeModelName || configuredModels.groups.length > 0)

  // Combined active flag: true whenever the model is thinking, running tools, or admitting a message.
  const isModelRunning = sessionRunning || submitting
  // Whether a native DSH approval or question prompt requires immediate user attention.
  const hasPendingInteraction = Boolean(pendingInteraction)
  // Whether the full Dynamic Island composer capsule should be expanded and visible.
  const isExpanded = hovered || focused || introVisible || hasPendingInteraction || modelMenuOpen
  // Visual presentation state: expanded composer, compact running pill, or fully hidden.
  const islandState: 'expanded' | 'compact' | 'hidden' = isExpanded
    ? 'expanded'
    : (isModelRunning ? 'compact' : 'hidden')

  // Reveals the Dynamic Island immediately when the pointer enters its display zone.
  const handleZoneMouseEnter = (): void => {
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current)
      leaveTimerRef.current = null
    }
    setHovered(true)
  }

  // Schedules hiding shortly after the pointer leaves the Dynamic Island footprint.
  const handleZoneMouseLeave = (): void => {
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current)
    }
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null
      setHovered(false)
    }, HOVER_LEAVE_DELAY_MS)
  }

  // Keeps the island open while focus moves between controls inside the dock.
  const handleZoneBlurCapture = (event: FocusEvent<HTMLDivElement>): void => {
    // Next element receiving keyboard focus, if any.
    const nextTarget = event.relatedTarget as Node | null
    if (!event.currentTarget.contains(nextTarget)) {
      setFocused(false)
    }
  }

  // Switches the session LLM and updates the global default selection when the user picks a model.
  const handlePickModel = async (nextSelection: ConfiguredModelSelection): Promise<void> => {
    if (!sessionId || isModelRunning) return
    if (
      activeSelection
      && activeSelection.provider === nextSelection.provider
      && activeSelection.model === nextSelection.model
      && (activeSelection.reasoningEffort ?? undefined) === (nextSelection.reasoningEffort ?? undefined)
    ) {
      setModelMenuOpen(false)
      return
    }
    setSwitchingModel(true)
    setSendError(null)
    try {
      await syncSessionModel(sessionId, nextSelection, { forceNotify: true })
      setConfiguredModels(prev => ({
        ...prev,
        defaultSelection: nextSelection,
        models: prev.models.map(item => ({
          ...item,
          isDefault: item.provider === nextSelection.provider && item.model === nextSelection.model,
        })),
      }))
      setModelMenuOpen(false)
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error))
    } finally {
      setSwitchingModel(false)
    }
  }

  // Submits the user's message combined with the view-specific system prompt to the bound DSH session.
  const handleSend = async (): Promise<void> => {
    // Composed message text including optional view system prompt.
    const outgoing = composeOutgoingPrompt(draft, systemPrompt, formatOutgoingPrompt)
    if (!outgoing || !sessionId || isModelRunning) return
    setSubmitting(true)
    setSendError(null)
    try {
      if (inheritLastModel && activeSelection) {
        await syncSessionModel(sessionId, activeSelection)
      }
      await sendPromptToSession(sessionId, outgoing, 'queue')
      setDraft('')
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto'
      }
    } catch (error) {
      setSendError(error instanceof Error ? error.message : String(error))
    } finally {
      setSubmitting(false)
    }
  }

  // Handles Enter-to-send, preserves Shift+Enter newlines, and lets Escape close menus or dismiss keyboard focus.
  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Escape') {
      if (modelMenuOpen) {
        setModelMenuOpen(false)
        return
      }
      event.currentTarget.blur()
      setFocused(false)
      return
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void handleSend()
    }
  }

  // Latest error message to display near the composer island, if any.
  const displayedError = sendError || sessionError || null

  return (
    <div
      className="lc-island-dock"
      data-lc-composer="true"
      data-island-state={islandState}
      data-active-model={activeSelection ? `${activeSelection.provider}/${activeSelection.model}` : undefined}
      onMouseEnter={handleZoneMouseEnter}
      onMouseMove={() => {
        if (!hovered) handleZoneMouseEnter()
      }}
      onMouseLeave={handleZoneMouseLeave}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={handleZoneBlurCapture}
    >
      {hasPendingInteraction && (
        <div className="lc-island-interaction-wrap">
          <PendingInteractionDock
            pendingInteraction={pendingInteraction}
            renderFactorySlot={renderFactorySlot}
          />
        </div>
      )}

      {islandState === 'compact' && (
        <div className="lc-island-live-pill" role="status" aria-live="polite">
          <span className="lc-running-pulse" aria-hidden="true" />
          <span className="lc-island-live-label">{t('running')}</span>
          {sessionId && sessionRunning && (
            <button
              type="button"
              className="lc-island-live-stop"
              title={t('stopRunningTitle')}
              onClick={() => void cancelSessionTurn(sessionId)}
            >
              {t('stop')}
            </button>
          )}
        </div>
      )}

      <div
        className={`lc-island-shell${isExpanded ? ' is-visible' : ' is-hidden'}`}
        aria-hidden={!isExpanded}
      >
        {!sessionId ? (
          <div className="lc-island-card is-unbound">
            <span className="lc-island-hint">
              Select a workspace in the top-right corner first to chat with the LLM and create files in your workspace.
            </span>
            {onRequestSelectWorkspace && (
              <button
                type="button"
                className="lc-small-btn is-primary"
                tabIndex={isExpanded ? 0 : -1}
                onClick={onRequestSelectWorkspace}
              >
                {t('selectWorkspace')}
              </button>
            )}
          </div>
        ) : (
          <div className="lc-island-card">
            <textarea
              ref={textareaRef}
              rows={1}
              className="lc-island-input"
              value={draft}
              placeholder={placeholder}
              aria-label={placeholder}
              tabIndex={isExpanded ? 0 : -1}
              onKeyDown={handleKeyDown}
              onChange={(e) => {
                setDraft(e.target.value)
                if (sendError) setSendError(null)
                const el = e.currentTarget
                el.style.height = 'auto'
                el.style.height = `${Math.min(120, el.scrollHeight)}px`
              }}
            />

            <div className="lc-island-footer">
              <div className="lc-island-trailing">
                {showModelChip && (
                  <div ref={modelPickerRef} className="lc-island-model-picker">
                    <button
                      type="button"
                      className={`lc-island-model-chip${modelMenuOpen ? ' is-open' : ''}`}
                      tabIndex={isExpanded ? 0 : -1}
                      disabled={isModelRunning || switchingModel}
                      aria-haspopup="menu"
                      aria-expanded={modelMenuOpen}
                      title={
                        activeModelName
                          ? `${activeEntry?.providerName ?? activeSelection?.provider ?? ''} · ${activeModelName}${activeEffortLabel ? ` · ${activeEffortLabel}` : ''}`
                          : t('selectConfiguredModelAria')
                      }
                      onClick={() => {
                        const nextOpen = !modelMenuOpen
                        setModelMenuOpen(nextOpen)
                        if (nextOpen) {
                          void loadConfiguredModels()
                        }
                      }}
                    >
                      <span className="lc-island-model-name">
                        {activeModelName ?? t('selectModel')}
                      </span>
                      {activeEffortLabel && (
                        <span className="lc-island-model-effort">{activeEffortLabel}</span>
                      )}
                      <ChevronDownIcon
                        size={12}
                        className={`lc-island-model-chevron${modelMenuOpen ? ' is-rotated' : ''}`}
                      />
                    </button>

                    {modelMenuOpen && (
                      <div
                        className="lc-island-model-menu"
                        role="menu"
                        aria-label={t('selectConfiguredModelAria')}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation()
                            setModelMenuOpen(false)
                          }
                        }}
                      >
                        {activeSelection && activeEffortOptions.length > 0 && (
                          <div className="lc-island-effort-strip">
                            <span className="lc-island-effort-title">{t('reasoningEffort')}</span>
                            <div className="lc-island-effort-pills">
                              {activeEffortOptions.map((level) => {
                                // Whether this reasoning effort level is currently selected.
                                const isCurrentEffort = activeEffortId === level.id
                                return (
                                  <button
                                    key={level.id}
                                    type="button"
                                    role="menuitemradio"
                                    aria-checked={isCurrentEffort}
                                    className={`lc-island-effort-pill${isCurrentEffort ? ' is-selected' : ''}`}
                                    onClick={() => void handlePickModel({
                                      provider: activeSelection.provider,
                                      model: activeSelection.model,
                                      reasoningEffort: level.id,
                                    })}
                                  >
                                    {level.name}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        )}

                        <div className="lc-island-model-scroll">
                          {configuredModels.groups.length === 0 ? (
                            <div className="lc-island-model-empty">
                              {loadingModels ? t('loadingModels') : t('noConfiguredModels')}
                            </div>
                          ) : (
                            configuredModels.groups.map(group => (
                              <div key={group.id} className="lc-island-model-group">
                                <div className="lc-island-model-group-title">{group.name}</div>
                                {group.models.map((item) => {
                                  // Whether this provider/model pair is currently active.
                                  const isSelected = activeSelection?.provider === group.id
                                    && activeSelection?.model === item.id
                                  // Reasoning effort preserved or initialized from model default.
                                  const nextEffort = isSelected
                                    ? (activeSelection?.reasoningEffort ?? item.reasoning?.defaultEffort)
                                    : item.reasoning?.defaultEffort
                                  return (
                                    <button
                                      key={`${group.id}/${item.id}`}
                                      type="button"
                                      role="menuitemradio"
                                      aria-checked={isSelected}
                                      className={`lc-island-model-option${isSelected ? ' is-selected' : ''}`}
                                      onClick={() => void handlePickModel({
                                        provider: group.id,
                                        model: item.id,
                                        ...(nextEffort ? { reasoningEffort: nextEffort } : {}),
                                      })}
                                    >
                                      <span className="lc-island-model-option-name">{item.name}</span>
                                      {isSelected && (
                                        <span className="lc-island-model-check">
                                          <CheckIcon size={13} />
                                        </span>
                                      )}
                                    </button>
                                  )
                                })}
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="lc-island-actions">
                  {sessionRunning && (
                    <button
                      type="button"
                      className="lc-island-stop-btn"
                      title={t('stopRunningTitle')}
                      tabIndex={isExpanded ? 0 : -1}
                      onClick={() => void cancelSessionTurn(sessionId)}
                    >
                      {t('stop')}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`lc-island-send${isModelRunning ? ' is-running' : ''}`}
                    disabled={isModelRunning || draft.trim().length === 0}
                    tabIndex={isExpanded ? 0 : -1}
                    title={isModelRunning ? t('running') : t('send')}
                    aria-label={isModelRunning ? t('running') : t('send')}
                    aria-live="polite"
                    onClick={() => void handleSend()}
                  >
                    {isModelRunning ? (
                      <>
                        <span className="lc-running-pulse" aria-hidden="true" />
                        <span>{t('running')}</span>
                      </>
                    ) : (
                      <SendIcon size={16} />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {isExpanded && displayedError && <div className="lc-island-error">{displayedError}</div>}
    </div>
  )
}
