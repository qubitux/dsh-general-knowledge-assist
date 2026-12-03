import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n.ts'
import type {
  DshPendingInteraction,
  DshRenderFactorySlot,
  ExcalidrawActionNotice,
  ExcalidrawController,
  ExcalidrawServiceStatus,
  WorkspaceDiagramItem,
} from '../types.ts'
import {
  clearExcalidrawCanvas,
  fetchExcalidrawStatus,
  listWorkspaceDiagrams,
  loadExcalidrawFromWorkspace,
  saveExcalidrawToWorkspace,
  startExcalidrawService,
  syncExcalidrawCanvas,
} from '../utils/api-client.ts'
import { CanvasIcon } from '../utils/icons.tsx'
import { ModelComposerBar } from './ModelComposerBar.tsx'

// Default view-specific system prompt injected for messages sent from the Excalidraw studio dialog.
export const DEFAULT_EXCALIDRAW_SYSTEM_PROMPT = [
  'The user is currently learning in the Excalidraw Canvas View.',
  'Prefer using the excalidraw MCP tools to draw clear, structured flowcharts, architecture diagrams, or concept maps on the live local canvas, and save diagram files into the active workspace when needed.',
].join('\n')

// Options configuring the shared Excalidraw controller hook.
export interface UseExcalidrawControllerOptions {
  // Whether the Excalidraw view is currently active and should auto-start/sync the local service.
  readonly enabled: boolean
  // Active workspace root directory where `.excalidraw` diagrams are saved and loaded.
  readonly workspacePath: string | null
  // Callback prompting the user to pick a workspace when none is active.
  readonly onRequestSelectWorkspace?: () => void
  // Optional callback invoked whenever a save, load, or clear action produces user feedback.
  readonly onNotice?: (notice: ExcalidrawActionNotice) => void
}

// Props accepted by the ExcalidrawStudioView component under the session view switcher.
export interface ExcalidrawStudioViewProps {
  // Active DSH session ID for submitting diagram instructions to the LLM.
  readonly sessionId: string | undefined
  // Active workspace root directory where `.excalidraw` diagrams are saved and loaded.
  readonly workspacePath: string | null
  // Whether the LLM is currently thinking or invoking Excalidraw MCP tools.
  readonly sessionRunning: boolean
  // Latest session error message, if any.
  readonly sessionError?: string | null
  // Pending manual approval or question prompt rendered above the composer.
  readonly pendingInteraction: DshPendingInteraction | undefined
  // DSH factory renderer forwarded to PendingInteractionDock.
  readonly renderFactorySlot?: DshRenderFactorySlot
  // Optional epoch-ms deadline keeping the Dynamic Island composer revealed on first view load.
  readonly initialRevealUntil?: number | null
  // Optional override for the Excalidraw composer system prompt.
  readonly systemPrompt?: string
  // Optional shared controller provided by LearningCoachWorkspace to stay synced with TopToolbar.
  readonly controller?: ExcalidrawController
  // Callback prompting the user to pick a workspace when none is active.
  readonly onRequestSelectWorkspace?: () => void
}

// Manages local Excalidraw service lifecycle, workspace diagram files, and toolbar actions.
export function useExcalidrawController({
  enabled,
  workspacePath,
  onRequestSelectWorkspace,
  onNotice,
}: UseExcalidrawControllerOptions): ExcalidrawController {
  // Live local Excalidraw server status returned by the host plugin API.
  const [serviceStatus, setServiceStatus] = useState<ExcalidrawServiceStatus>({
    state: 'starting',
    url: null,
    port: null,
    workspacePath: null,
    mcpRegistered: false,
    error: null,
  })
  // Saved `.excalidraw` files discovered inside the active workspace.
  const [diagrams, setDiagrams] = useState<readonly WorkspaceDiagramItem[]>([])
  // Currently selected workspace diagram relative path.
  const [selectedDiagram, setSelectedDiagram] = useState('')
  // Whether the save-filename popover is visible.
  const [savingPromptOpen, setSavingPromptOpen] = useState(false)
  // Target filename input when saving the live canvas to the workspace.
  const [saveFileName, setSaveFileName] = useState('concept-map.excalidraw')
  // Latest feedback message emitted by save, load, or clear actions.
  const [actionNotice, setActionNotice] = useState<ExcalidrawActionNotice | null>(null)
  // Busy guard during start, save, load, or clear requests.
  const [busy, setBusy] = useState(false)
  // Cache-busting key incremented when explicitly reloading the embedded Excalidraw iframe.
  const [iframeRevision, setIframeRevision] = useState(0)
  // Whether the embedded Excalidraw server's native header bar is visible (hidden by default via CSS clip).
  const [serverHeaderVisible, setServerHeaderVisible] = useState(false)
  // Tracks previous workspace path to rebind EXCALIDRAW_EXPORT_DIR when the user switches workspaces.
  const lastBoundWorkspaceRef = useRef<string | null>(null)
  // Tracks latest service state without re-triggering auto-start effects on error.
  const serviceStateRef = useRef<ExcalidrawServiceStatus['state']>(serviceStatus.state)
  serviceStateRef.current = serviceStatus.state
  // Tracks latest workspace-selection callback to keep memoized handlers stable.
  const onRequestSelectWorkspaceRef = useRef(onRequestSelectWorkspace)
  onRequestSelectWorkspaceRef.current = onRequestSelectWorkspace
  // Tracks latest notice callback to keep memoized handlers stable.
  const onNoticeRef = useRef(onNotice)
  onNoticeRef.current = onNotice

  // Records a feedback notice locally and forwards it to the parent toast handler if provided.
  const emitNotice = useCallback((notice: ExcalidrawActionNotice): void => {
    setActionNotice(notice)
    onNoticeRef.current?.(notice)
  }, [])

  // Refreshes the list of `.excalidraw` files inside the active workspace.
  const refreshDiagrams = useCallback(async (): Promise<void> => {
    if (!workspacePath) {
      setDiagrams([])
      return
    }
    try {
      // Discovered workspace diagram items.
      const files = await listWorkspaceDiagrams(workspacePath)
      setDiagrams(files)
    } catch {
      // Non-fatal: workspace may not have a diagrams folder yet.
    }
  }, [workspacePath])

  // Starts or rebinds the local Excalidraw service for the active workspace.
  const ensureLocalService = useCallback(async (forceStart = false): Promise<void> => {
    setBusy(true)
    setActionNotice(null)
    try {
      // Current server status snapshot before deciding whether to start or rebind.
      const current = await fetchExcalidrawStatus()
      // Whether the local server must be started or rebound to the current workspace.
      const needsStart = forceStart
        || current.state !== 'running'
        || Boolean(workspacePath && current.workspacePath !== workspacePath)
      // Resulting service status after optional startup.
      const next = needsStart ? await startExcalidrawService(workspacePath) : current
      setServiceStatus(next)
      if (next.state === 'running') {
        lastBoundWorkspaceRef.current = next.workspacePath
      }
    } catch (error) {
      setServiceStatus(prev => ({
        ...prev,
        state: 'error',
        error: error instanceof Error ? error.message : String(error),
      }))
    } finally {
      setBusy(false)
    }
  }, [workspacePath])

  // Restarts/refreshes the local Excalidraw service, reloads the iframe, and refreshes workspace diagrams.
  const refreshService = useCallback(async (): Promise<void> => {
    await ensureLocalService(true)
    setIframeRevision(v => v + 1)
    await refreshDiagrams()
  }, [ensureLocalService, refreshDiagrams])

  // Auto-start local Excalidraw while active and rebind when switching workspaces.
  useEffect(() => {
    if (!enabled) {
      setSavingPromptOpen(false)
      return
    }
    if (lastBoundWorkspaceRef.current !== workspacePath || serviceStateRef.current !== 'running') {
      void ensureLocalService(false)
    }
    void refreshDiagrams()
  }, [enabled, workspacePath, ensureLocalService, refreshDiagrams])

  // Saves the current live Excalidraw canvas into `<workspace>/<notesDir>/diagrams/`.
  const saveDiagram = useCallback(async (): Promise<void> => {
    if (!workspacePath) {
      onRequestSelectWorkspaceRef.current?.()
      return
    }
    // Sanitized target filename with a default fallback.
    const cleanName = saveFileName.trim() || 'diagram.excalidraw'
    setBusy(true)
    setActionNotice(null)
    try {
      // Save result payload from the host workspace API.
      const saved = await saveExcalidrawToWorkspace(workspacePath, cleanName)
      setSelectedDiagram(saved.relativePath)
      setSavingPromptOpen(false)
      emitNotice({
        kind: 'info',
        text: `Saved ${saved.elementCount} elements to workspace: ${saved.relativePath}`,
      })
      await refreshDiagrams()
    } catch (error) {
      emitNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }, [workspacePath, saveFileName, emitNotice, refreshDiagrams])

  // Loads a saved `.excalidraw` file from the workspace onto the live Excalidraw canvas.
  const loadDiagram = useCallback(async (relativePath: string): Promise<void> => {
    setSelectedDiagram(relativePath)
    if (!workspacePath || !relativePath) return
    setBusy(true)
    setActionNotice(null)
    try {
      // Load result payload from the host workspace API.
      const loaded = await loadExcalidrawFromWorkspace(workspacePath, relativePath)
      setSaveFileName(relativePath.split('/').pop() || 'diagram.excalidraw')
      emitNotice({
        kind: 'info',
        text: `Loaded ${loaded.elementCount} elements: ${loaded.relativePath}`,
      })
    } catch (error) {
      emitNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }, [workspacePath, emitNotice])

  // Clears the live Excalidraw canvas to start a new diagram.
  const createNewCanvas = useCallback(async (): Promise<void> => {
    if (!workspacePath) {
      onRequestSelectWorkspaceRef.current?.()
      return
    }
    setBusy(true)
    setActionNotice(null)
    try {
      await clearExcalidrawCanvas(workspacePath)
      setSelectedDiagram('')
      emitNotice({ kind: 'info', text: 'Canvas cleared. Ready to start a new diagram.' })
    } catch (error) {
      emitNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }, [workspacePath, emitNotice])

  // Syncs live Excalidraw canvas elements with the backend server (`POST /api/elements/sync`).
  const syncCanvas = useCallback(async (): Promise<void> => {
    setBusy(true)
    setActionNotice(null)
    try {
      // Sync result payload returned by `/api/learning-coach/excalidraw/sync`.
      const synced = await syncExcalidrawCanvas(workspacePath)
      emitNotice({ kind: 'info', text: `Synced ${synced.count} canvas elements to backend.` })
    } catch (error) {
      emitNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }, [workspacePath, emitNotice])

  // Clears all elements on the live Excalidraw canvas (`DELETE /api/elements/clear`).
  const clearCanvas = useCallback(async (): Promise<void> => {
    setBusy(true)
    setActionNotice(null)
    try {
      // Clear result payload returned by `/api/learning-coach/excalidraw/clear`.
      const cleared = await clearExcalidrawCanvas(workspacePath)
      setSelectedDiagram('')
      emitNotice({
        kind: 'info',
        text: cleared.count > 0 ? `Canvas cleared (${cleared.count} elements removed).` : 'Canvas cleared.',
      })
    } catch (error) {
      emitNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }, [workspacePath, emitNotice])

  return useMemo<ExcalidrawController>(() => ({
    serviceStatus,
    diagrams,
    selectedDiagram,
    savingPromptOpen,
    saveFileName,
    actionNotice,
    busy,
    iframeRevision,
    serverHeaderVisible,
    setServerHeaderVisible,
    setSavingPromptOpen,
    setSaveFileName,
    ensureLocalService,
    refreshService,
    loadDiagram,
    createNewCanvas,
    saveDiagram,
    syncCanvas,
    clearCanvas,
  }), [
    serviceStatus,
    diagrams,
    selectedDiagram,
    savingPromptOpen,
    saveFileName,
    actionNotice,
    busy,
    iframeRevision,
    serverHeaderVisible,
    ensureLocalService,
    refreshService,
    loadDiagram,
    createNewCanvas,
    saveDiagram,
    syncCanvas,
    clearCanvas,
  ])
}

// Local Excalidraw whiteboard studio view rendering the live canvas stage and bottom LLM dialog bar.
export function ExcalidrawStudioView({
  sessionId,
  workspacePath,
  sessionRunning,
  sessionError,
  pendingInteraction,
  renderFactorySlot,
  initialRevealUntil,
  systemPrompt,
  controller,
  onRequestSelectWorkspace,
}: ExcalidrawStudioViewProps): ReactNode {
  // Fallback internal controller used only when ExcalidrawStudioView is rendered standalone without LearningCoachWorkspace.
  const internalController = useExcalidrawController({
    enabled: !controller,
    workspacePath,
    onRequestSelectWorkspace,
  })
  // Effective controller powering the canvas iframe and startup fallback.
  const activeController = controller ?? internalController
  const { serviceStatus, busy, iframeRevision, serverHeaderVisible, ensureLocalService } = activeController

  return (
    <section className="lc-pane-shell" aria-label={t('excalidrawViewAria')}>
      <div className={`lc-canvas-stage${serverHeaderVisible ? ' is-header-visible' : ''}`}>
        {serviceStatus.state === 'running' && serviceStatus.url ? (
          <iframe
            key={`${serviceStatus.url}-${iframeRevision}`}
            src={serviceStatus.url}
            title={t('localExcalidrawTitle')}
            className="lc-canvas-iframe"
            allow="clipboard-read; clipboard-write"
          />
        ) : (
          <div className="lc-canvas-empty">
            <CanvasIcon size={28} />
            <h3 className="lc-canvas-empty-title">
              {serviceStatus.state === 'starting'
                ? 'Starting local Excalidraw service...'
                : 'Local Excalidraw service is not ready'}
            </h3>
            <p className="lc-canvas-empty-desc">
              Excalidraw and excalidraw-mcp are bundled with this plugin. Start the local service to draw live diagrams with the LLM and save scenes to your workspace.
            </p>
            {serviceStatus.error && <div className="lc-canvas-error">{serviceStatus.error}</div>}
            <button
              type="button"
              className="lc-small-btn is-primary"
              disabled={busy}
              onClick={() => void ensureLocalService(true)}
            >
              {busy ? t('starting') : t('startLocalExcalidraw')}
            </button>
          </div>
        )}
      </div>

      <ModelComposerBar
        sessionId={sessionId}
        sessionRunning={sessionRunning}
        sessionError={sessionError}
        pendingInteraction={pendingInteraction}
        renderFactorySlot={renderFactorySlot}
        placeholder="Send drawing instructions to the LLM, e.g., draw an HTTP request lifecycle flowchart in Excalidraw..."
        systemPrompt={systemPrompt ?? DEFAULT_EXCALIDRAW_SYSTEM_PROMPT}
        initialRevealUntil={initialRevealUntil}
        onRequestSelectWorkspace={onRequestSelectWorkspace}
      />
    </section>
  )
}
