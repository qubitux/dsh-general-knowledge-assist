import type { ReactNode } from 'react'

// View identifiers available inside the Learning Coach session view switcher.
export type LearningSessionViewKind = 'excalidraw' | 'text'

// Built-in DSH conversation view identifiers preserved in the top toolbar.
export type NativeDshViewId = 'chat' | 'trajectory' | 'context' | 'fleet'

// Active mode of the top studio toolbar: custom learning views or an original DSH view.
export type TopToolbarMode = 'learning' | NativeDshViewId

// Minimal typed shape of a DSH workspace entry from useWorkspaces().
export interface DshWorkspaceView {
  // Unique workspace identifier managed by DSH.
  readonly workspaceId: string
  // Display title of the workspace.
  readonly title: string
  // Absolute directory path on disk.
  readonly path: string
  // Ordered session IDs belonging to this workspace.
  readonly sessionIds: readonly string[]
  // ISO timestamp when the workspace was created.
  readonly createdAt?: string
}

// Minimal typed snapshot returned by DSH useWorkspaces().
export interface DshWorkspaceSnapshot {
  // All DSH-managed workspaces.
  readonly items: readonly DshWorkspaceView[]
  // Archived session IDs across all workspaces.
  readonly archivedSessionIds?: readonly string[]
  // Pinned session IDs across all workspaces.
  readonly pinnedSessionIds?: readonly string[]
  // Current load phase of the workspace list.
  readonly phase?: 'pending' | 'ready'
}

// Minimal typed summary of one DSH session row.
export interface DshSessionSummary {
  // Unique session identifier.
  readonly id: string
  // Optional durable session title.
  readonly title?: string
  // Human-readable fallback title.
  readonly displayTitle: string
  // Absolute working directory path bound to the session.
  readonly cwd?: string
  // Whether this session currently has an active running turn.
  readonly running: boolean
  // Whether this session has not yet received any prompt.
  readonly blank: boolean
  // Last activity timestamp in epoch milliseconds.
  readonly updatedAt: number
  // Optional parent session ID for subagents.
  readonly parentId?: string
  // Optional origin tag for subagent sessions.
  readonly origin?: string
}

// Minimal typed snapshot returned by DSH useSessions().
export interface DshSessionListState {
  // Ordered Host session IDs.
  readonly ids: readonly string[]
  // Map from session ID to session summary metadata.
  readonly byId: Readonly<Record<string, DshSessionSummary | undefined>>
  // Arrival phase of the session catalog.
  readonly phase?: string
}

// Minimal typed snapshot returned by DSH useSession().
export interface DshSessionSnapshot {
  // Whether the model/agent loop is currently running.
  readonly running: boolean
  // Whether the session is still a blank new session.
  readonly blank: boolean
  // Whether a prompt has been submitted at least once.
  readonly promptAttempted?: boolean
  // Whether the session is awaiting its first durable turn.
  readonly awaitingFirstTurn?: boolean
  // Current history stream state.
  readonly openState?: string
  // Whether the session has been removed on the host.
  readonly removed?: boolean
  // Latest prompt admission error message, if any.
  readonly promptError?: string | null
  // Latest agent runtime error message, if any.
  readonly lastAgentError?: string | null
  // Pending local prompt echoes not yet retired.
  readonly pendingSubmissions?: readonly unknown[]
}

// Minimal typed snapshot returned by DSH useConversation().
export interface DshConversationSnapshot {
  // Ordered assembled conversation nodes for the active session.
  readonly nodes?: readonly DshConversationNode[]
  // Active target views currently subscribed to this conversation.
  readonly activeTargets?: ReadonlySet<string>
  // Partial assistant streaming output, if a turn is currently streaming.
  readonly partialAssistant?: {
    // Streaming text content blocks.
    readonly blocks?: readonly DshContentBlock[]
    // Plain streaming text fallback.
    readonly text?: string
  } | null
}

// Minimal typed representation of one assembled conversation node.
export interface DshConversationNode {
  // Node discriminant (e.g., 'assistant', 'user', 'tool', etc.).
  readonly kind?: string
  // Optional message role for message-shaped nodes.
  readonly role?: string
  // Optional sequence number in the session log.
  readonly seq?: number
  // Structured content blocks (text, thinking/reasoning, tool calls).
  readonly blocks?: readonly DshContentBlock[]
  // Alternative content field on some conversation nodes.
  readonly content?: string | readonly DshContentBlock[]
  // Plain text payload when present.
  readonly text?: string
}

// Minimal typed content block inside an assistant or user message.
export interface DshContentBlock {
  // Block type (e.g., 'text', 'thinking', 'reasoning', 'tool_use').
  readonly type?: string
  // Text body for 'text' blocks.
  readonly text?: string
}

// Minimal typed shape of a DSH PendingApproval interaction.
export interface DshPendingApproval {
  // Discriminator identifying a tool approval request.
  readonly kind: 'approval'
  // Unique render key for this approval request.
  readonly key: string
  // Session owning this approval request.
  readonly sessionId: string
  // Name of the tool requesting escalation.
  readonly toolName: string
  // Optional correlated tool call ID.
  readonly callId?: string
  // Plain-text reason supplied by the host.
  readonly reason?: string
  // Localized display reason dictionary.
  readonly displayReason?: Readonly<Record<string, string>>
  // Whether this request can still accept a user decision.
  readonly answerable: boolean
  // Resolve the host approval waterfall with the chosen outcome.
  answer(outcome: 'allowed-once' | 'rejected'): Promise<void>
}

// Single option inside a DSH PendingQuestion item.
export interface DshQuestionOption {
  // Option label sent verbatim in the answer payload.
  readonly label: string
  // Optional explanation for this option.
  readonly description?: string
}

// Single question entry inside a DSH PendingQuestion batch.
export interface DshQuestionItem {
  // Stable question identifier echoed back in the answer.
  readonly id: string
  // Question prompt text shown to the learner.
  readonly question: string
  // Optional short header label.
  readonly header?: string
  // Optional detailed context or Markdown body.
  readonly detail?: string
  // Whether multiple options may be selected simultaneously.
  readonly multiSelect?: boolean
  // Optional predefined answer choices.
  readonly options?: readonly DshQuestionOption[]
}

// Minimal typed shape of a DSH PendingQuestion interaction.
export interface DshPendingQuestion {
  // Discriminator identifying a user question or plan-review card.
  readonly kind: 'question' | 'plan-review'
  // Unique render key for this question request.
  readonly key: string
  // Session owning this question request.
  readonly sessionId: string
  // Ordered questions awaiting user answers.
  readonly questions: readonly DshQuestionItem[]
  // Optional correlated tool call ID.
  readonly callId?: string
  // Dismissal semantics ('hide' keeps request reachable; 'cancel' aborts it).
  readonly dismissal?: 'hide' | 'cancel'
  // Submit the complete answer batch to DSH.
  answer(payload: {
    answers: Array<{
      id: string
      selected?: string[]
      text?: string
    }>
  }): Promise<void>
  // Dismiss or cancel the pending question prompt.
  dismiss(): Promise<void>
  // Freeze any active auto-continue countdown while the user is editing.
  engage?: () => void
}

// Union of supported pending user interactions from DSH useSessionStatus().
export type DshPendingInteraction = DshPendingApproval | DshPendingQuestion

// Entry in the DSH SessionStatusSnapshot map.
export interface DshSessionStatusEntry {
  // Latest known running flag.
  readonly running?: boolean
  // Active pending approval or question awaiting the user.
  readonly pendingInteraction?: DshPendingInteraction
}

// Retained session reference handle returned by ctx.sessions.retain().
export interface DshSessionReference {
  // Retained session identifier.
  readonly sessionId: string
  // Underlying controller session binding.
  readonly binding?: unknown
  // Release this retained reference when no longer needed.
  release(): void
}

// Minimal typed SessionProvider component injected by DSH slot runtime.
export type DshSessionProviderComponent = (props: {
  // Explicit retained session reference to bind, or undefined for absent.
  readonly session?: DshSessionReference
  // Optional empty-state renderer when no session is bound.
  readonly empty?: () => ReactNode
  // Scoped slot children.
  readonly children: ReactNode
}) => ReactNode

// Minimal typed renderFactorySlot function injected by DSH slot runtime.
export type DshRenderFactorySlot = (
  name: string,
  props: Record<string, unknown>,
  options?: {
    slots?: Record<string, (props: Record<string, unknown>) => ReactNode>
    fallback?: ReactNode
  },
) => ReactNode

// Minimal typed renderSlot function injected by DSH slot runtime.
export type DshRenderSlot = (
  key: string,
  owner: Record<string, unknown>,
  opts?: Record<string, unknown>,
) => ReactNode

// Selector hook shape matching DSH SnapshotSelectorHook.
export type DshSelectorHook<T> = <Selected = T>(
  selector?: (snapshot: T) => Selected,
) => Selected

// Optional selector hook shape matching DSH MaybeSnapshotSelectorHook.
export type DshMaybeSelectorHook<T> = <Selected = T | undefined>(
  selector?: (snapshot: T | undefined) => Selected,
) => Selected

// Props delivered to our root `main` slot component by DSH's slot renderer.
export interface LearningCoachMainSlotProps {
  // Global DSH sessions list hook.
  useSessions?: DshSelectorHook<DshSessionListState>
  // Global DSH workspaces list hook.
  useWorkspaces?: DshSelectorHook<DshWorkspaceSnapshot>
  // Global DSH session status map hook (includes pendingInteraction).
  useSessionStatus?: DshSelectorHook<ReadonlyMap<string, DshSessionStatusEntry>>
  // Framework-injected SessionProvider for binding our session-maybe child slot.
  SessionProvider?: DshSessionProviderComponent
  // Framework-injected child slot renderer.
  renderSlot?: DshRenderSlot
  // Framework-injected reusable factory renderer.
  renderFactorySlot?: DshRenderFactorySlot
}

// Props delivered to our `session-maybe` child slot component inside SessionProvider.
export interface LearningCoachSessionShellProps extends LearningCoachMainSlotProps {
  // Currently bound session ID, or undefined when none is selected.
  sessionId?: string
  // Scoped session lifecycle selector hook.
  useSession?: DshMaybeSelectorHook<DshSessionSnapshot>
  // Scoped assembled conversation selector hook.
  useConversation?: DshMaybeSelectorHook<DshConversationSnapshot>
  // Active top toolbar mode passed from parent shell.
  toolbarMode: TopToolbarMode
  // Active single-selected learning view ('excalidraw' or 'text') passed from parent shell.
  selectedLearningView: LearningSessionViewKind
  // Currently selected workspace root path on disk.
  workspacePath: string | null
  // Per-view epoch-ms deadlines controlling the 5-second first-load Dynamic Island reveal.
  firstRevealDeadlines?: Partial<Record<LearningSessionViewKind, number>>
  // Shared Excalidraw state and actions synchronized with TopToolbar.
  excalidrawController?: ExcalidrawController
  // Callback invoked when the user asks to switch to a different workspace/session.
  onRequestSelectWorkspace: () => void
}

// Single node in the hierarchical Markdown heading outline tree.
export interface MarkdownHeadingNode {
  // Stable DOM anchor ID matching the rendered heading element.
  readonly id: string
  // Heading nesting depth (1 through 6).
  readonly level: number
  // Plain visible text of the heading.
  readonly text: string
  // 1-based source line number in the Markdown document.
  readonly line: number
  // Nested child headings beneath this heading.
  readonly children: MarkdownHeadingNode[]
}

// Metadata for one Markdown file discovered inside the active workspace.
export interface WorkspaceDocumentItem {
  // Workspace-relative POSIX path (e.g., "edu-notes/rust/notes.md").
  readonly relativePath: string
  // Display filename or short title.
  readonly name: string
  // Last modified timestamp in epoch milliseconds.
  readonly updatedAt: number
  // File size in bytes.
  readonly size: number
}

// Metadata for one `.excalidraw` file stored inside the active workspace.
export interface WorkspaceDiagramItem {
  // Workspace-relative POSIX path (e.g., "edu-notes/diagrams/architecture.excalidraw").
  readonly relativePath: string
  // Display filename without directory prefix.
  readonly name: string
  // Last modified timestamp in epoch milliseconds.
  readonly updatedAt: number
  // File size in bytes.
  readonly size: number
}

// Runtime status payload returned by `/api/learning-coach/excalidraw/status`.
export interface ExcalidrawServiceStatus {
  // Current lifecycle state of the local Excalidraw server.
  readonly state: 'stopped' | 'starting' | 'running' | 'error'
  // Local HTTP URL of the embedded Excalidraw canvas page when running.
  readonly url: string | null
  // Local listening TCP port when active.
  readonly port: number | null
  // Active workspace root currently bound as EXCALIDRAW_EXPORT_DIR.
  readonly workspacePath: string | null
  // Whether the excalidraw MCP server is currently registered with DSH mcpManager.
  readonly mcpRegistered: boolean
  // Latest diagnostic error message when state is 'error'.
  readonly error: string | null
}

// Feedback message emitted after an Excalidraw canvas operation.
export interface ExcalidrawActionNotice {
  // Visual severity level of the feedback notice.
  readonly kind: 'info' | 'error'
  // Human-readable feedback text.
  readonly text: string
}

// Shared Excalidraw controller state and actions bridged between TopToolbar and ExcalidrawStudioView.
export interface ExcalidrawController {
  // Live local Excalidraw server status returned by the host plugin API.
  readonly serviceStatus: ExcalidrawServiceStatus
  // Saved `.excalidraw` files discovered inside the active workspace.
  readonly diagrams: readonly WorkspaceDiagramItem[]
  // Currently selected workspace diagram relative path.
  readonly selectedDiagram: string
  // Whether the save-filename popover is currently open.
  readonly savingPromptOpen: boolean
  // Target filename input when saving the live canvas to the workspace.
  readonly saveFileName: string
  // Latest feedback notice from save, load, or clear actions.
  readonly actionNotice: ExcalidrawActionNotice | null
  // Busy guard during start, save, load, or clear requests.
  readonly busy: boolean
  // Cache-busting key incremented when explicitly reloading the embedded Excalidraw iframe.
  readonly iframeRevision: number
  // Whether the embedded Excalidraw server's native top header bar is revealed (hidden by default).
  readonly serverHeaderVisible: boolean
  // Updates visibility of the embedded Excalidraw server's native top header bar.
  readonly setServerHeaderVisible: (visible: boolean) => void
  // Updates visibility of the save-filename popover.
  readonly setSavingPromptOpen: (open: boolean) => void
  // Updates the target filename input value.
  readonly setSaveFileName: (name: string) => void
  // Starts or rebinds the local Excalidraw service for the active workspace.
  readonly ensureLocalService: (forceStart?: boolean) => Promise<void>
  // Restarts/refreshes the local Excalidraw service, iframe, and diagram list.
  readonly refreshService: () => Promise<void>
  // Loads a saved `.excalidraw` file from the workspace onto the live canvas.
  readonly loadDiagram: (relativePath: string) => Promise<void>
  // Clears the live Excalidraw canvas to start a new diagram.
  readonly createNewCanvas: () => Promise<void>
  // Saves the current live Excalidraw canvas into the workspace.
  readonly saveDiagram: () => Promise<void>
  // Syncs the live Excalidraw canvas elements with the backend (`POST /api/elements/sync`).
  readonly syncCanvas: () => Promise<void>
  // Clears all elements on the live Excalidraw canvas (`DELETE /api/elements/clear`).
  readonly clearCanvas: () => Promise<void>
}
