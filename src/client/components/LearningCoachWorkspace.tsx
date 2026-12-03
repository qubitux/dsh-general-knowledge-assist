import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  connectSessionInWorkspace,
  ensureWorkspaceManagedInDsh,
  findManagedWorkspaceByPath,
  normalizeFsPath,
  retainDshSession,
  subscribeLearningCoachReenter,
} from '../services/dsh-bridge.ts'
import type {
  DshSessionReference,
  DshSessionSummary,
  LearningCoachMainSlotProps,
  LearningCoachSessionShellProps,
  LearningSessionViewKind,
  TopToolbarMode,
} from '../types.ts'
import { ExcalidrawStudioView, useExcalidrawController } from './ExcalidrawStudioView.tsx'
import { NativeDshViewHost } from './NativeDshViewHost.tsx'
import { TextStudioView } from './TextStudioView.tsx'
import { TopToolbar } from './TopToolbar.tsx'

// LocalStorage key persisting the user's single-selected learning view across reloads.
const VIEWS_STORAGE_KEY = 'dsh-general-knowledge-assist:session-views'
// Default single-selected learning view displayed when opening Learning Coach.
const DEFAULT_LEARNING_VIEW: LearningSessionViewKind = 'excalidraw'
// Duration (ms) to keep each view's Dynamic Island composer visible upon first load after opening Learning Coach.
export const FIRST_LOAD_REVEAL_MS = 5000
// Child slot key rendered inside SessionProvider to receive scoped DSH session hooks.
export const SESSION_SHELL_SLOT_NAME = 'learning-coach.session-shell' as const

// Scoped session body rendered inside DSH's SessionProvider (receives useSession, useConversation, renderFactorySlot).
export function LearningCoachSessionShell({
  sessionId,
  useSession,
  useSessions,
  useSessionStatus,
  useConversation,
  renderFactorySlot,
  toolbarMode,
  selectedLearningView,
  workspacePath,
  firstRevealDeadlines,
  excalidrawController,
  onRequestSelectWorkspace,
}: LearningCoachSessionShellProps): ReactNode {
  // Live session lifecycle snapshot for the bound session.
  const session = useSession ? useSession(s => s) : undefined
  // Catalog summary entry for the bound session.
  const summary = useSessions ? useSessions(s => (sessionId ? s.byId[sessionId] : undefined)) : undefined
  // Live assembled conversation snapshot (used by TextStudioView without thinking blocks and NativeDshViewHost).
  const conversation = useConversation ? useConversation(c => c) : undefined
  // Pending manual approval or ask-user interaction for the bound session.
  const pendingInteraction = useSessionStatus
    ? useSessionStatus(map => (sessionId ? map.get(sessionId)?.pendingInteraction : undefined))
    : undefined

  // Render original DSH conversation views (chat/trajectory/context/fleet) + native DSH bottom composer.
  if (toolbarMode !== 'learning') {
    return (
      <NativeDshViewHost
        sessionId={sessionId}
        viewId={toolbarMode}
        session={session}
        summary={summary}
        conversation={conversation}
        renderFactorySlot={renderFactorySlot}
        onRequestSelectWorkspace={onRequestSelectWorkspace}
      />
    )
  }

  // Whether the LLM is currently running or executing tools.
  const isRunning = Boolean(session?.running)
  // Combined session error feedback string.
  const sessionError = session?.promptError || session?.lastAgentError || null

  if (selectedLearningView === 'excalidraw') {
    return (
      <ExcalidrawStudioView
        sessionId={sessionId}
        workspacePath={workspacePath}
        sessionRunning={isRunning}
        sessionError={sessionError}
        pendingInteraction={pendingInteraction}
        renderFactorySlot={renderFactorySlot}
        initialRevealUntil={firstRevealDeadlines?.excalidraw}
        controller={excalidrawController}
        onRequestSelectWorkspace={onRequestSelectWorkspace}
      />
    )
  }

  return (
    <TextStudioView
      sessionId={sessionId}
      workspacePath={workspacePath}
      sessionRunning={isRunning}
      sessionError={sessionError}
      conversation={conversation}
      pendingInteraction={pendingInteraction}
      renderFactorySlot={renderFactorySlot}
      initialRevealUntil={firstRevealDeadlines?.text}
      onRequestSelectWorkspace={onRequestSelectWorkspace}
    />
  )
}

// Root main-slot page rendered when clicking Learning Coach on DSH's left navigation rail.
export function LearningCoachWorkspace({
  useSessions,
  useWorkspaces,
  SessionProvider,
  renderSlot,
  renderFactorySlot,
}: LearningCoachMainSlotProps): ReactNode {
  // Global DSH session list state.
  const sessionsState = useSessions ? useSessions(s => s) : { ids: [], byId: {} }
  // Global DSH managed workspace snapshot.
  const workspacesState = useWorkspaces ? useWorkspaces(w => w) : { items: [], phase: 'ready' as const }

  // Active top toolbar mode ('learning' or one of the 4 original DSH tabs).
  const [toolbarMode, setToolbarMode] = useState<TopToolbarMode>('learning')
  // Single-selected learning view ('excalidraw' or 'text').
  const [selectedLearningView, setSelectedLearningView] = useState<LearningSessionViewKind>(() => {
    try {
      const saved = JSON.parse(globalThis.localStorage?.getItem(VIEWS_STORAGE_KEY) ?? 'null') as unknown
      if (saved === 'excalidraw' || saved === 'text') return saved
      if (Array.isArray(saved)) {
        const firstValid = saved.find(
          (item): item is LearningSessionViewKind => item === 'excalidraw' || item === 'text',
        )
        if (firstValid) return firstValid
      }
    } catch {
      // Ignore storage access errors in private browsing or tests.
    }
    return DEFAULT_LEARNING_VIEW
  })
  // Explicitly selected session ID chosen inside this studio page (falls back to DSH's latest session).
  const [pinnedSessionId, setPinnedSessionId] = useState<string | null>(null)
  // Explicitly selected workspace ID when switching workspaces via the top-right dropdown.
  const [pinnedWorkspaceId, setPinnedWorkspaceId] = useState<string | null>(null)
  // Controlled open state for the top-right workspace selector dropdown.
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false)
  // Retained DSH session reference passed to `<SessionProvider session={ref}>`.
  const [retainedRef, setRetainedRef] = useState<DshSessionReference | null>(null)
  // Transient status toast banner (e.g., workspace registration or Excalidraw save/load feedback).
  const [toast, setToast] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  // Per-view first-load Dynamic Island reveal deadlines (epoch ms) scoped to each visit of Learning Coach.
  const [firstRevealDeadlines, setFirstRevealDeadlines] = useState<
    Partial<Record<LearningSessionViewKind, number>>
  >(() => ({ [selectedLearningView]: Date.now() + FIRST_LOAD_REVEAL_MS }))
  // Tracks latest active view and toolbar mode for resetting deadlines on sidebar re-entry.
  const latestViewStateRef = useRef({ toolbarMode, selectedLearningView })
  latestViewStateRef.current = { toolbarMode, selectedLearningView }
  // Tracks unmanaged directory paths already submitted for auto-registration to prevent duplicate RPCs.
  const autoRegisteredPathsRef = useRef<Set<string>>(new Set())

  // Starts a 5-second initial reveal the first time either learning view becomes visible during this visit.
  useEffect(() => {
    if (toolbarMode !== 'learning') return
    setFirstRevealDeadlines((prev) => {
      if (prev[selectedLearningView] !== undefined) return prev
      return { ...prev, [selectedLearningView]: Date.now() + FIRST_LOAD_REVEAL_MS }
    })
  }, [toolbarMode, selectedLearningView])

  // Resets first-load reveal tracking if the host keeps this workspace mounted across sidebar panel switches.
  useEffect(() => subscribeLearningCoachReenter(() => {
    const { toolbarMode: currentMode, selectedLearningView: currentView } = latestViewStateRef.current
    if (currentMode !== 'learning') {
      setFirstRevealDeadlines({})
      return
    }
    setFirstRevealDeadlines({ [currentView]: Date.now() + FIRST_LOAD_REVEAL_MS })
  }), [])

  // Displays a transient studio toast message for 3.2 seconds.
  const showToast = useCallback((message: string, kind: 'info' | 'error' = 'info'): void => {
    setToast({ kind, text: message })
  }, [])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3200)
    return () => clearTimeout(timer)
  }, [toast])

  // Identify sessions whose cwd does not belong to any DSH-managed workspace.
  const unmanagedSessions = useMemo(() => {
    const managedSessionIds = new Set<string>()
    for (const ws of workspacesState.items) {
      for (const sid of ws.sessionIds) {
        managedSessionIds.add(sid)
      }
    }
    const results: DshSessionSummary[] = []
    for (const id of sessionsState.ids) {
      const summary = sessionsState.byId[id]
      if (!summary || summary.origin === 'subagent' || summary.parentId) continue
      const inManagedById = managedSessionIds.has(summary.id)
      const inManagedByPath = Boolean(findManagedWorkspaceByPath(workspacesState.items, summary.cwd))
      if (!inManagedById && !inManagedByPath && summary.cwd) {
        results.push(summary)
      }
    }
    return results.sort((a, b) => b.updatedAt - a.updatedAt)
  }, [sessionsState, workspacesState.items])

  // Resolve the effective active session ID for this studio page.
  const activeSessionId = useMemo(() => {
    if (pinnedSessionId && sessionsState.byId[pinnedSessionId]) {
      return pinnedSessionId
    }
    // Fall back to the most recently updated primary session in DSH.
    let latest: DshSessionSummary | undefined
    for (const id of sessionsState.ids) {
      const candidate = sessionsState.byId[id]
      if (!candidate || candidate.origin === 'subagent' || candidate.parentId) continue
      if (!latest || candidate.updatedAt > latest.updatedAt) {
        latest = candidate
      }
    }
    return latest?.id ?? null
  }, [pinnedSessionId, sessionsState])

  // Summary metadata of the currently active session.
  const activeSession = activeSessionId ? sessionsState.byId[activeSessionId] : undefined

  // Resolve the active workspace object and absolute directory path.
  const activeWorkspace = useMemo(() => {
    if (pinnedWorkspaceId) {
      const byPinned = workspacesState.items.find(ws => ws.workspaceId === pinnedWorkspaceId)
      if (byPinned) return byPinned
    }
    if (activeSessionId) {
      const bySession = workspacesState.items.find(ws => ws.sessionIds.includes(activeSessionId))
      if (bySession) return bySession
    }
    if (activeSession?.cwd) {
      const byPath = findManagedWorkspaceByPath(workspacesState.items, activeSession.cwd)
      if (byPath) return byPath
    }
    return workspacesState.items[0]
  }, [pinnedWorkspaceId, activeSessionId, activeSession?.cwd, workspacesState.items])

  // Effective workspace root directory path on disk where all notes and diagrams must be created.
  const activeWorkspacePath = activeSession?.cwd || activeWorkspace?.path || null
  // Whether the Excalidraw view is currently visible and its toolbar controls should appear in TopToolbar.
  const isExcalidrawActive = toolbarMode === 'learning' && selectedLearningView === 'excalidraw'
  // Shared Excalidraw service state and toolbar actions synchronized between TopToolbar and ExcalidrawStudioView.
  const excalidrawController = useExcalidrawController({
    enabled: isExcalidrawActive,
    workspacePath: activeWorkspacePath,
    onRequestSelectWorkspace: () => setWorkspaceMenuOpen(true),
    onNotice: notice => showToast(notice.text, notice.kind),
  })

  // Requirement 4: whenever the active session belongs to a directory NOT in DSH workspace management, add it automatically.
  useEffect(() => {
    if (workspacesState.phase === 'pending') return
    const cwd = normalizeFsPath(activeSession?.cwd)
    if (!cwd) return
    if (findManagedWorkspaceByPath(workspacesState.items, cwd)) return
    if (autoRegisteredPathsRef.current.has(cwd)) return

    autoRegisteredPathsRef.current.add(cwd)
    void ensureWorkspaceManagedInDsh(cwd, workspacesState.items)
      .then((created) => {
        if (created) {
          setPinnedWorkspaceId(created.workspaceId)
          showToast(`Automatically added workspace "${created.title}" to DSH workspace management.`)
        }
      })
      .catch(() => {
        autoRegisteredPathsRef.current.delete(cwd)
      })
  }, [activeSession?.cwd, workspacesState.items, workspacesState.phase])

  // Retain the active DSH session generation so scoped hooks (`useSession`, `useConversation`) stay live inside SessionProvider.
  useEffect(() => {
    if (!activeSessionId) {
      setRetainedRef(null)
      return
    }
    const reference = retainDshSession(activeSessionId)
    setRetainedRef(reference)
    return () => {
      reference?.release()
    }
  }, [activeSessionId])

  // Selects a single active learning view ('excalidraw' or 'text') and persists it to localStorage.
  const handleSelectLearningView = (viewKind: LearningSessionViewKind): void => {
    setSelectedLearningView(viewKind)
    setToolbarMode('learning')
    try {
      globalThis.localStorage?.setItem(VIEWS_STORAGE_KEY, JSON.stringify(viewKind))
    } catch {
      // Ignore storage write errors.
    }
  }

  // Switches to a DSH-managed workspace and connects/reuses a session inside it without leaving our panel.
  const handleSelectManagedWorkspace = (workspaceId: string): void => {
    setPinnedWorkspaceId(workspaceId)
    const targetWorkspace = workspacesState.items.find(ws => ws.workspaceId === workspaceId)
    // Prefer an existing non-blank recent session in this workspace, otherwise connect a fresh session.
    const existingSessionId = targetWorkspace?.sessionIds
      .map(id => sessionsState.byId[id])
      .filter((item): item is DshSessionSummary => Boolean(item))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id
    if (existingSessionId) {
      setPinnedSessionId(existingSessionId)
      showToast(`Switched workspace to: ${targetWorkspace?.title || workspaceId}`)
      return
    }
    void connectSessionInWorkspace(workspaceId)
      .then((newSessionId) => {
        if (newSessionId) {
          setPinnedSessionId(newSessionId)
          showToast(`Switched workspace to: ${targetWorkspace?.title || workspaceId}`)
        }
      })
      .catch((error) => {
        showToast(error instanceof Error ? error.message : 'Failed to switch workspace.')
      })
  }

  // Selects an unmanaged session and registers its directory into DSH workspace management.
  const handleSelectUnmanagedSession = (sessionSummary: DshSessionSummary): void => {
    setPinnedSessionId(sessionSummary.id)
    if (!sessionSummary.cwd) return
    void ensureWorkspaceManagedInDsh(sessionSummary.cwd, workspacesState.items)
      .then((created) => {
        if (created) {
          setPinnedWorkspaceId(created.workspaceId)
          showToast(`Added session directory "${created.title}" to DSH workspace management.`)
        }
      })
      .catch((error) => {
        showToast(error instanceof Error ? error.message : 'Failed to add directory to workspace management.')
      })
  }

  // Adds any chosen local directory to DSH workspace management and connects a session in it.
  const handleAddLocalWorkspacePath = async (dirPath: string): Promise<void> => {
    const workspace = await ensureWorkspaceManagedInDsh(dirPath, workspacesState.items)
    if (!workspace) {
      throw new Error('DSH workspace management service is unavailable in this environment.')
    }
    setPinnedWorkspaceId(workspace.workspaceId)
    const newSessionId = await connectSessionInWorkspace(workspace.workspaceId)
    if (newSessionId) {
      setPinnedSessionId(newSessionId)
    }
    showToast(`Added and switched to workspace: ${workspace.title}`)
  }

  // Owner props forwarded into the session-scoped child slot.
  const shellOwnerProps = {
    toolbarMode,
    selectedLearningView,
    workspacePath: activeWorkspacePath,
    firstRevealDeadlines,
    excalidrawController,
    onRequestSelectWorkspace: () => setWorkspaceMenuOpen(true),
  }

  // Render the session-scoped body through DSH's SessionProvider + declared child slot, with graceful fallback for unit tests.
  const renderSessionBody = (): ReactNode => {
    if (SessionProvider && renderSlot) {
      const slotNode = renderSlot(SESSION_SHELL_SLOT_NAME, shellOwnerProps)
      return retainedRef
        ? <SessionProvider session={retainedRef}>{slotNode}</SessionProvider>
        : <SessionProvider>{slotNode}</SessionProvider>
    }
    return (
      <LearningCoachSessionShell
        sessionId={activeSessionId ?? undefined}
        renderFactorySlot={renderFactorySlot}
        {...shellOwnerProps}
      />
    )
  }

  return (
    <div className="lc-studio" data-learning-coach-workspace="true">
      <TopToolbar
        mode={toolbarMode}
        selectedLearningView={selectedLearningView}
        onSelectLearningView={handleSelectLearningView}
        onSelectMode={setToolbarMode}
        workspaces={workspacesState.items}
        unmanagedSessions={unmanagedSessions}
        activeWorkspaceId={activeWorkspace?.workspaceId ?? null}
        activeWorkspacePath={activeWorkspacePath}
        activeSessionId={activeSessionId}
        workspaceMenuOpen={workspaceMenuOpen}
        onWorkspaceMenuOpenChange={setWorkspaceMenuOpen}
        onSelectManagedWorkspace={handleSelectManagedWorkspace}
        onSelectUnmanagedSession={handleSelectUnmanagedSession}
        onAddLocalWorkspacePath={handleAddLocalWorkspacePath}
        excalidrawControls={isExcalidrawActive ? excalidrawController : undefined}
      />

      <main className="lc-workspace-body">
        {toast && (
          <div
            className={`lc-toast-banner${toast.kind === 'error' ? ' is-error' : ''}`}
            role={toast.kind === 'error' ? 'alert' : 'status'}
            aria-live="polite"
          >
            {toast.text}
          </div>
        )}
        {renderSessionBody()}
      </main>
    </div>
  )
}
