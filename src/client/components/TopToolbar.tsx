import { useEffect, useRef, useState, type ReactNode } from 'react'
import { t, type UiLabelKey } from '../i18n.ts'
import {
  listHostDirectoryViaDsh,
  normalizeFsPath,
  pickLocalDirectoryViaDsh,
} from '../services/dsh-bridge.ts'
import type {
  DshSessionSummary,
  DshWorkspaceView,
  ExcalidrawController,
  LearningSessionViewKind,
  NativeDshViewId,
  TopToolbarMode,
} from '../types.ts'
import { DropdownMenu, type DropdownSection } from '../utils/dropdown.tsx'
import {
  CanvasIcon,
  DocumentIcon,
  FolderIcon,
  PlusIcon,
  RefreshIcon,
  SaveIcon,
} from '../utils/icons.tsx'

// Ordered original DSH conversation tabs preserved in the top toolbar.
const NATIVE_VIEW_TABS: ReadonlyArray<{ readonly id: NativeDshViewId; readonly labelKey: UiLabelKey }> = [
  { id: 'chat', labelKey: 'nativeViewChat' },
  { id: 'trajectory', labelKey: 'nativeViewTrajectory' },
  { id: 'context', labelKey: 'nativeViewContext' },
  { id: 'fleet', labelKey: 'nativeViewFleet' },
]

// Single-select learning view buttons rendered directly on the left of the toolbar.
const LEARNING_VIEW_BUTTONS: ReadonlyArray<{
  readonly value: LearningSessionViewKind
  readonly labelKey: UiLabelKey
  readonly titleKey: UiLabelKey
  readonly icon: ReactNode
}> = [
  {
    value: 'excalidraw',
    labelKey: 'viewExcalidraw',
    titleKey: 'switchToExcalidrawTitle',
    icon: <CanvasIcon size={14} />,
  },
  {
    value: 'text',
    labelKey: 'viewText',
    titleKey: 'switchToTextTitle',
    icon: <DocumentIcon size={14} />,
  },
]

// Props accepted by the TopToolbar component.
export interface TopToolbarProps {
  // Currently active toolbar mode ('learning' or one of the native DSH views).
  readonly mode: TopToolbarMode
  // Active single-selected learning view ('excalidraw' or 'text').
  readonly selectedLearningView: LearningSessionViewKind
  // Callback selecting one learning view ('excalidraw' or 'text').
  readonly onSelectLearningView: (view: LearningSessionViewKind) => void
  // Callback switching between 'learning' and original DSH views.
  readonly onSelectMode: (mode: TopToolbarMode) => void
  // All DSH-managed workspaces from useWorkspaces().
  readonly workspaces: readonly DshWorkspaceView[]
  // Ungrouped sessions whose cwd is not registered in DSH workspace management.
  readonly unmanagedSessions: readonly DshSessionSummary[]
  // Currently selected workspace ID if bound to a managed workspace.
  readonly activeWorkspaceId: string | null
  // Currently selected workspace root path on disk.
  readonly activeWorkspacePath: string | null
  // Currently active session ID.
  readonly activeSessionId: string | null
  // Whether the top-right workspace picker menu is currently open.
  readonly workspaceMenuOpen: boolean
  // Controlled open-state change handler for the workspace picker menu.
  readonly onWorkspaceMenuOpenChange: (open: boolean) => void
  // Selects a DSH-managed workspace and connects a session inside it.
  readonly onSelectManagedWorkspace: (workspaceId: string) => void
  // Selects an unmanaged session and registers its cwd into DSH workspace management.
  readonly onSelectUnmanagedSession: (session: DshSessionSummary) => void
  // Registers an arbitrary local directory path into DSH workspace management and binds it.
  readonly onAddLocalWorkspacePath: (dirPath: string) => Promise<void>
  // Optional active Excalidraw controller rendered into the toolbar's left action slot and right status slot.
  readonly excalidrawControls?: ExcalidrawController
}

// Top studio toolbar combining single-select learning view buttons, original DSH tabs, Excalidraw controls/status, and top-right workspace picker.
export function TopToolbar({
  mode,
  selectedLearningView,
  onSelectLearningView,
  onSelectMode,
  workspaces,
  unmanagedSessions,
  activeWorkspaceId,
  activeWorkspacePath,
  activeSessionId,
  workspaceMenuOpen,
  onWorkspaceMenuOpenChange,
  onSelectManagedWorkspace,
  onSelectUnmanagedSession,
  onAddLocalWorkspacePath,
  excalidrawControls,
}: TopToolbarProps): ReactNode {
  // Whether the fallback manual/browsable folder picker is expanded inside the workspace menu.
  const [showFolderBrowser, setShowFolderBrowser] = useState(false)
  // Current directory path typed or navigated in the fallback browser.
  const [browserPath, setBrowserPath] = useState('')
  // Child directories listed by DSH host directory listing API.
  const [browserEntries, setBrowserEntries] = useState<Array<{ name: string; path: string }>>([])
  // Loading flag while browsing or adding a workspace directory.
  const [busyWorkspaceAction, setBusyWorkspaceAction] = useState(false)
  // Inline error feedback inside the workspace dropdown.
  const [workspaceError, setWorkspaceError] = useState<string | null>(null)
  // Container ref wrapping the Excalidraw save button and filename popover for outside-click dismissal.
  const savePopoverRef = useRef<HTMLDivElement | null>(null)
  // Input ref used to auto-focus the Excalidraw filename box when opening the save popover.
  const saveInputRef = useRef<HTMLInputElement | null>(null)

  // Whether the Excalidraw save-filename popover is currently open.
  const isSavingPromptOpen = Boolean(excalidrawControls?.savingPromptOpen)
  // Stable setter to close the Excalidraw save-filename popover.
  const setSavingPromptOpen = excalidrawControls?.setSavingPromptOpen

  // Focus the filename input and attach outside-click / Escape dismissal while the save popover is open.
  useEffect(() => {
    if (!isSavingPromptOpen || !setSavingPromptOpen) return
    saveInputRef.current?.focus()
    const handlePointerDown = (event: MouseEvent): void => {
      if (savePopoverRef.current && !savePopoverRef.current.contains(event.target as Node)) {
        setSavingPromptOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setSavingPromptOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isSavingPromptOpen, setSavingPromptOpen])

  // Status indicator dot class derived from the local Excalidraw service state.
  const excalidrawStatusDotClass = excalidrawControls
    ? `lc-status-dot${
      excalidrawControls.serviceStatus.state === 'running'
        ? ' is-running'
        : excalidrawControls.serviceStatus.state === 'starting'
          ? ' is-starting'
          : excalidrawControls.serviceStatus.state === 'error'
            ? ' is-error'
            : ''
    }`
    : ''

  // Combined local canvas URL and excalidraw-mcp status text shown in the toolbar's right slot.
  const excalidrawStatusText = excalidrawControls
    ? excalidrawControls.serviceStatus.url
      ? `Local Canvas: ${excalidrawControls.serviceStatus.url} | ${excalidrawControls.serviceStatus.mcpRegistered ? 'excalidraw-mcp connected' : 'excalidraw-mcp disconnected'}`
      : excalidrawControls.serviceStatus.state === 'error'
        ? 'Local canvas not ready'
        : 'Waiting for local Excalidraw service'
    : ''

  // Full hover tooltip text including any Excalidraw startup error message.
  const excalidrawStatusTitle = excalidrawControls?.serviceStatus.error
    ? `${excalidrawStatusText} (${excalidrawControls.serviceStatus.error})`
    : excalidrawStatusText

  // Resolve current workspace display title for the top-right button.
  const activeWorkspace = workspaces.find(ws => ws.workspaceId === activeWorkspaceId)
    ?? workspaces.find(ws => normalizeFsPath(ws.path) === normalizeFsPath(activeWorkspacePath))
  // Short directory basename fallback when a workspace path is active before title sync.
  const activePathBasename = activeWorkspacePath
    ? activeWorkspacePath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || activeWorkspacePath
    : null
  // Label displayed on the top-right workspace selector dropdown trigger.
  const workspaceTriggerLabel = activeWorkspace?.title || activePathBasename || t('selectWorkspace')

  // Build dropdown sections for DSH-managed workspaces and unmanaged sessions.
  const workspaceSections: DropdownSection<string>[] = [
    {
      title: t('dshWorkspacesTitle'),
      options: workspaces.map(ws => ({
        value: `ws:${ws.workspaceId}`,
        label: ws.title === 'default-workspace' ? t('defaultWorkspace') : ws.title,
        description: ws.path,
        icon: <FolderIcon size={14} />,
      })),
    },
  ]

  if (unmanagedSessions.length > 0) {
    workspaceSections.push({
      title: t('unmanagedSessionsTitle'),
      options: unmanagedSessions.map(sess => ({
        value: `unmanaged:${sess.id}`,
        label: sess.displayTitle || sess.id,
        description: sess.cwd || t('unknownPath'),
        badge: t('autoAddWorkspaceBadge'),
        icon: <FolderIcon size={14} />,
      })),
    })
  }

  // Selected value keys highlighted inside the workspace dropdown.
  const selectedWorkspaceKeys: string[] = []
  if (activeWorkspace) {
    selectedWorkspaceKeys.push(`ws:${activeWorkspace.workspaceId}`)
  } else if (activeSessionId) {
    selectedWorkspaceKeys.push(`unmanaged:${activeSessionId}`)
  }

  // Handles picking an item inside the top-right workspace menu.
  const handleWorkspaceOptionSelect = (encodedValue: string): void => {
    setWorkspaceError(null)
    if (encodedValue.startsWith('ws:')) {
      onSelectManagedWorkspace(encodedValue.slice(3))
      return
    }
    if (encodedValue.startsWith('unmanaged:')) {
      const targetId = encodedValue.slice(10)
      const session = unmanagedSessions.find(item => item.id === targetId)
      if (session) {
        onSelectUnmanagedSession(session)
      }
    }
  }

  // Loads subdirectories from the DSH host for the inline fallback folder browser.
  const loadFallbackDirectory = async (targetDir?: string): Promise<void> => {
    setBusyWorkspaceAction(true)
    setWorkspaceError(null)
    try {
      const listing = await listHostDirectoryViaDsh(targetDir)
      if (listing) {
        setBrowserPath(listing.path)
        setBrowserEntries(listing.entries.slice(0, 30))
      }
      setShowFolderBrowser(true)
    } catch (error) {
      setShowFolderBrowser(true)
      setWorkspaceError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyWorkspaceAction(false)
    }
  }

  // Triggers DSH's native folder picker, falling back gracefully to the inline host directory browser.
  const handlePickNewWorkspace = async (): Promise<void> => {
    setBusyWorkspaceAction(true)
    setWorkspaceError(null)
    try {
      const pickedPath = await pickLocalDirectoryViaDsh()
      if (pickedPath) {
        await onAddLocalWorkspacePath(pickedPath)
        setShowFolderBrowser(false)
        onWorkspaceMenuOpenChange(false)
        return
      }
      // If native picker is unsupported or cancelled without selection, open inline directory browser.
      await loadFallbackDirectory(activeWorkspacePath || undefined)
    } catch {
      await loadFallbackDirectory(activeWorkspacePath || undefined)
    } finally {
      setBusyWorkspaceAction(false)
    }
  }

  // Confirms adding the typed or browsed folder path into DSH workspace management.
  const handleConfirmManualPath = async (): Promise<void> => {
    const trimmed = browserPath.trim()
    if (!trimmed) {
      setWorkspaceError('Please enter a valid local absolute directory path.')
      return
    }
    setBusyWorkspaceAction(true)
    setWorkspaceError(null)
    try {
      await onAddLocalWorkspacePath(trimmed)
      setShowFolderBrowser(false)
      onWorkspaceMenuOpenChange(false)
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyWorkspaceAction(false)
    }
  }

  return (
    <header className="lc-topbar" role="banner">
      <div className="lc-topbar-left">
        <div className="lc-view-switch-group" role="radiogroup" aria-label={t('sessionViewsAria')}>
          {LEARNING_VIEW_BUTTONS.map((view) => {
            // Whether this learning view is currently selected.
            const isActive = mode === 'learning' && selectedLearningView === view.value
            return (
              <button
                key={view.value}
                type="button"
                role="radio"
                aria-checked={isActive}
                title={t(view.titleKey)}
                className={`lc-view-switch-btn${isActive ? ' is-active' : ''}`}
                onClick={() => onSelectLearningView(view.value)}
              >
                <span className="lc-view-switch-icon" aria-hidden="true">{view.icon}</span>
                <span>{t(view.labelKey)}</span>
              </button>
            )
          })}
        </div>

        <span className="lc-topbar-divider" aria-hidden="true" />

        <nav className="lc-tab-group" role="tablist" aria-label={t('sessionToolbarAria')}>
          {NATIVE_VIEW_TABS.map((tab) => {
            // Whether this original DSH tab is currently selected.
            const isActive = mode === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`lc-tab-btn${isActive ? ' is-active' : ''}`}
                onClick={() => onSelectMode(tab.id)}
              >
                {t(tab.labelKey)}
              </button>
            )
          })}
        </nav>

        {excalidrawControls && (
          <>
            <span className="lc-topbar-divider" aria-hidden="true" />
            <div className="lc-topbar-excalidraw-actions" role="toolbar" aria-label={t('excalidrawActionsAria')}>
              <select
                className="lc-select"
                aria-label={t('selectDiagramAria')}
                value={excalidrawControls.selectedDiagram}
                onChange={e => void excalidrawControls.loadDiagram(e.target.value)}
              >
                <option value="">{t('liveCanvasOption')}</option>
                {excalidrawControls.diagrams.map(item => (
                  <option key={item.relativePath} value={item.relativePath}>
                    {item.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className="lc-small-btn"
                title={t('refreshExcalidrawTitle')}
                disabled={excalidrawControls.busy}
                onClick={() => void excalidrawControls.refreshService()}
              >
                <RefreshIcon size={13} />
              </button>

              <button
                type="button"
                className="lc-small-btn"
                disabled={excalidrawControls.busy || excalidrawControls.serviceStatus.state !== 'running'}
                onClick={() => void excalidrawControls.createNewCanvas()}
              >
                <PlusIcon size={13} />
                <span>{t('newCanvas')}</span>
              </button>

              <div ref={savePopoverRef} className="lc-topbar-save-wrap">
                <button
                  type="button"
                  className="lc-small-btn is-primary"
                  disabled={excalidrawControls.busy || excalidrawControls.serviceStatus.state !== 'running'}
                  onClick={() => excalidrawControls.setSavingPromptOpen(!excalidrawControls.savingPromptOpen)}
                >
                  <SaveIcon size={13} />
                  <span>{t('saveToWorkspace')}</span>
                </button>

                {excalidrawControls.savingPromptOpen && (
                  <div className="lc-topbar-save-popover" role="dialog" aria-label={t('saveCanvasDialogAria')}>
                    <input
                      ref={saveInputRef}
                      type="text"
                      className="lc-text-input"
                      value={excalidrawControls.saveFileName}
                      placeholder="Enter filename (e.g., architecture.excalidraw)"
                      onChange={e => excalidrawControls.setSaveFileName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          void excalidrawControls.saveDiagram()
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="lc-small-btn is-primary"
                      disabled={excalidrawControls.busy}
                      onClick={() => void excalidrawControls.saveDiagram()}
                    >
                      {t('save')}
                    </button>
                    <button
                      type="button"
                      className="lc-small-btn"
                      onClick={() => excalidrawControls.setSavingPromptOpen(false)}
                    >
                      {t('cancel')}
                    </button>
                  </div>
                )}
              </div>

              <DropdownMenu<'sync' | 'clear' | 'toggle-header'>
                label={t('canvasActions')}
                active={excalidrawControls.serverHeaderVisible}
                selectedValues={excalidrawControls.serverHeaderVisible ? ['toggle-header'] : []}
                triggerClassName="lc-topbar-compact-trigger"
                ariaLabel={t('canvasMenuAria')}
                minWidth={210}
                sections={[
                  {
                    title: t('excalidrawControlsTitle'),
                    options: [
                      {
                        value: 'sync',
                        label: t('syncToBackend'),
                        description: 'POST /api/elements/sync',
                        disabled: excalidrawControls.busy || excalidrawControls.serviceStatus.state !== 'running',
                      },
                      {
                        value: 'clear',
                        label: t('clearCanvas'),
                        description: 'DELETE /api/elements/clear',
                        disabled: excalidrawControls.busy || excalidrawControls.serviceStatus.state !== 'running',
                      },
                      {
                        value: 'toggle-header',
                        label: excalidrawControls.serverHeaderVisible ? t('hideNativeHeader') : t('showNativeHeader'),
                        description: t('toggleNativeHeaderDesc'),
                      },
                    ],
                  },
                ]}
                onSelect={(action) => {
                  if (action === 'sync') {
                    void excalidrawControls.syncCanvas()
                  } else if (action === 'clear') {
                    void excalidrawControls.clearCanvas()
                  } else {
                    excalidrawControls.setServerHeaderVisible(!excalidrawControls.serverHeaderVisible)
                  }
                }}
              />
            </div>
          </>
        )}
      </div>

      <div className="lc-topbar-right">
        {excalidrawControls && (
          <>
            <div
              className="lc-topbar-excalidraw-status"
              title={excalidrawStatusTitle}
              aria-label={t('excalidrawStatusAria')}
            >
              <span
                className={excalidrawStatusDotClass}
                title={`Local service status: ${excalidrawControls.serviceStatus.state}`}
              />
              <span className="lc-topbar-status-text">{excalidrawStatusText}</span>
            </div>
            <span className="lc-topbar-divider" aria-hidden="true" />
          </>
        )}

        <DropdownMenu<string>
          label={workspaceTriggerLabel}
          icon={<FolderIcon size={15} />}
          active={Boolean(activeWorkspacePath)}
          selectedValues={selectedWorkspaceKeys}
          sections={workspaceSections}
          onSelect={handleWorkspaceOptionSelect}
          align="right"
          open={workspaceMenuOpen}
          onOpenChange={(nextOpen) => {
            onWorkspaceMenuOpenChange(nextOpen)
            if (!nextOpen) {
              setShowFolderBrowser(false)
              setWorkspaceError(null)
            }
          }}
          ariaLabel={t('selectWorkspace')}
          minWidth={280}
          footer={
            showFolderBrowser ? (
              <div className="lc-dir-browser">
                <div className="lc-dir-input-row">
                  <input
                    type="text"
                    className="lc-text-input"
                    value={browserPath}
                    placeholder="/path/to/workspace"
                    onChange={e => setBrowserPath(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void handleConfirmManualPath()
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="lc-small-btn is-primary"
                    disabled={busyWorkspaceAction}
                    onClick={() => void handleConfirmManualPath()}
                  >
                    {t('add')}
                  </button>
                </div>
                {browserEntries.length > 0 && (
                  <div style={{ maxHeight: '130px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    {browserEntries.map(entry => (
                      <button
                        key={entry.path}
                        type="button"
                        className="lc-dropdown-item"
                        onClick={() => void loadFallbackDirectory(entry.path)}
                      >
                        <FolderIcon size={13} />
                        <span className="lc-dropdown-item-label">{entry.name}</span>
                      </button>
                    ))}
                  </div>
                )}
                {workspaceError && <div className="lc-composer-error">{workspaceError}</div>}
              </div>
            ) : (
              <div>
                <button
                  type="button"
                  className="lc-dropdown-footer-btn"
                  disabled={busyWorkspaceAction}
                  onClick={() => void handlePickNewWorkspace()}
                >
                  <PlusIcon size={14} />
                  <span>{busyWorkspaceAction ? t('openingDirPicker') : t('chooseLocalDirAction')}</span>
                </button>
                {workspaceError && <div className="lc-composer-error" style={{ padding: '4px 8px 0' }}>{workspaceError}</div>}
              </div>
            )
          }
        />
      </div>
    </header>
  )
}
