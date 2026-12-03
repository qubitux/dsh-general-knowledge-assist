import type { Context } from '@deepseek-ai/cordis'
import type { ConfiguredModelSelection } from '../../../utils/getModels.ts'
import type {
  DshContentBlock,
  DshConversationSnapshot,
  DshSessionReference,
  DshWorkspaceView,
  NativeDshViewId,
} from '../types.ts'

// Minimal duck-typed handle for a live DSH Client SessionFace.
interface DshSessionFaceLike {
  // Submits a text/media prompt into the session loop.
  prompt(
    content: Array<{ type: 'text'; text: string }>,
    mode: 'queue' | 'steer',
  ): Promise<{ ok: boolean; error?: { message?: string } }>
  // Cancels the currently running turn.
  cancel(): Promise<{ ok: boolean; error?: { message?: string } }>
  // Optional durable projections registry exposing per-session `modelSelection` state.
  projections?: {
    faceOf?(name: 'modelSelection'): { getSnapshot(): { next?: ConfiguredModelSelection } | undefined } | undefined
  }
}

// Minimal duck-typed interface for DSH's client `sessions` service.
interface DshSessionsServiceLike {
  // Retains a session generation without switching the main layout panel.
  retain(target: string, options: { source: string }): DshSessionReference
  // Creates or reuses a session in the given workspace or directory.
  create(opts?: { workspaceId?: string; cwd?: string; sessionId?: string }): Promise<string>
  // Borrows an already-retained live session binding.
  binding(id: string): { session?: DshSessionFaceLike } | undefined
  // Returns subagent routing address when the session is an addressed subagent.
  subagentAddress?(id: string): unknown
}

// Minimal duck-typed interface for DSH's `remote.session` model selection RPC.
interface DshRemoteSessionModelLike {
  selectModel?(request: {
    sessionId: string
    provider: string
    model: string
    reasoningEffort?: string
  }): Promise<{ ok?: boolean; error?: { code?: string; message?: string } }>
}

// Minimal duck-typed interface for DSH's `remote` event bus service.
interface DshRemoteBusLike {
  session?: DshRemoteSessionModelLike
  $on?(event: string, listener: () => void): (() => void) | void
}

// Minimal duck-typed interface for DSH's shared `modelDirectories` service.
interface DshModelDirectoriesLike {
  directoryFor?(sessionId: string): {
    store?: { getSnapshot(): { current?: ConfiguredModelSelection | null } }
    select?(selection: ConfiguredModelSelection): Promise<{ ok?: boolean; error?: { code?: string; message?: string } }>
  }
}

// Minimal duck-typed interface for DSH's client `workspaces` service.
interface DshWorkspacesServiceLike {
  // Registers a local directory path in DSH's workspace management.
  create(input: { path: string }): Promise<DshWorkspaceView>
  // Observable workspace snapshot source.
  list?: { getSnapshot(): { items: readonly DshWorkspaceView[] } }
}

// Minimal duck-typed interface for DSH's client `uiWorkspace` navigation service.
interface DshUiWorkspaceServiceLike {
  // Connects or creates a reusable session in a workspace without leaving our panel.
  connectWorkspace(workspaceId: string): Promise<string>
  // Opens the host native directory picker dialog.
  pickDirectory(): Promise<string | null>
  // Lists subdirectories inside a host path for browser fallback directory picking.
  listDirectory?(path?: string): Promise<{
    path: string
    entries: Array<{ name: string; path: string; isDirectory?: boolean }>
  }>
}

// Minimal duck-typed interface for DSH's client `uiConversation` assembly service.
interface DshUiConversationServiceLike {
  // Resolves the per-session conversation assembly binding.
  binding(sessionId: string): { activate?: (target: string) => void } | undefined
}

// Minimal duck-typed interface for DSH's client `slots` registry service.
interface DshSlotsLookupLike {
  // Lists registered entries for a given slot name.
  entries?(slotName: string): ReadonlyArray<{ options?: { id?: string; label?: string | (() => string) } }>
}

// Active Cordis client context captured during client plugin `apply(ctx)`.
let activeClientCtx: Context | null = null
// Listeners notified when the left sidebar Learning Coach entry transitions from inactive to active.
const learningCoachReenterListeners = new Set<() => void>()
// Listeners notified whenever DSH broadcasts model/settings updates across conversations or workspaces.
const modelConfigUpdateListeners = new Set<() => void>()
// Cleanup disposers for active remote/connection listeners tied to `activeClientCtx`.
let remoteEventDisposers: Array<() => void> = []
// Deduplicates concurrent `selectModel` sync calls keyed by `<sessionId>::<provider>/<model>/<effort>`.
const inFlightModelSyncs = new Map<string, Promise<boolean>>()

// Broadcasts a model-configuration update to all mounted Learning Coach subscribers.
function notifyModelConfigUpdated(): void {
  for (const listener of modelConfigUpdateListeners) {
    listener()
  }
}

// Stores the active Cordis client context for bridge operations and subscribes to DSH model update broadcasts.
export function setClientBridgeContext(ctx: Context | null): void {
  for (const dispose of remoteEventDisposers) {
    try {
      dispose()
    } catch {
      // Ignore listener teardown failures on unload.
    }
  }
  remoteEventDisposers = []
  inFlightModelSyncs.clear()
  activeClientCtx = ctx
  if (!ctx) return

  const remote = getService<DshRemoteBusLike>('remote')
  if (remote && typeof remote.$on === 'function') {
    for (const eventName of [
      'settings/document-updated',
      'llm/models-updated',
      'llm/adapters-updated',
      'credentials/record-updated',
      'credentials/reference-updated',
    ]) {
      const dispose = remote.$on(eventName, notifyModelConfigUpdated)
      if (typeof dispose === 'function') {
        remoteEventDisposers.push(dispose)
      }
    }
  }
  const ctxEvents = ctx as unknown as { on?: (event: string, listener: () => void) => (() => void) | void }
  if (typeof ctxEvents.on === 'function') {
    const disposeReset = ctxEvents.on('connection/reset', notifyModelConfigUpdated)
    if (typeof disposeReset === 'function') {
      remoteEventDisposers.push(disposeReset)
    }
  }
}

// Returns the active Cordis client context so utilities like `utils/getModels.ts` can read live DSH services.
export function getClientBridgeContext(): Context | null {
  return activeClientCtx
}

// Subscribes to DSH model/settings change broadcasts across conversations and workspaces.
export function subscribeModelConfigUpdates(listener: () => void): () => void {
  modelConfigUpdateListeners.add(listener)
  return () => {
    modelConfigUpdateListeners.delete(listener)
  }
}

// Syncs a DSH session's active LLM to the requested ConfiguredModelSelection (skipping if already matched).
export async function syncSessionModel(
  sessionId: string,
  selection: ConfiguredModelSelection,
  options?: { readonly forceNotify?: boolean },
): Promise<boolean> {
  if (!sessionId || !selection.provider || !selection.model) return false
  const sessionsService = getService<DshSessionsServiceLike>('sessions')
  if (sessionsService?.subagentAddress?.(sessionId) !== undefined) {
    return false
  }

  // Check whether the session already uses this exact provider/model/effort to avoid redundant RPCs.
  const modelDirectories = getService<DshModelDirectoriesLike>('modelDirectories')
  let current: ConfiguredModelSelection | null | undefined
  if (modelDirectories && typeof modelDirectories.directoryFor === 'function') {
    try {
      current = modelDirectories.directoryFor(sessionId)?.store?.getSnapshot().current
    } catch {
      // Fallback to direct projection lookup below.
    }
  }
  if (!current) {
    try {
      current = sessionsService?.binding(sessionId)?.session?.projections?.faceOf?.('modelSelection')?.getSnapshot()?.next
    } catch {
      current = undefined
    }
  }
  if (
    current
    && current.provider === selection.provider
    && current.model === selection.model
    && (current.reasoningEffort ?? undefined) === (selection.reasoningEffort ?? undefined)
  ) {
    return true
  }

  // Deduplicate concurrent sync requests for the same session and model selection.
  const syncKey = `${sessionId}::${selection.provider}/${selection.model}/${selection.reasoningEffort ?? ''}`
  const existing = inFlightModelSyncs.get(syncKey)
  if (existing) return existing

  const task = (async (): Promise<boolean> => {
    try {
      if (modelDirectories && typeof modelDirectories.directoryFor === 'function') {
        try {
          const directory = modelDirectories.directoryFor(sessionId)
          if (directory && typeof directory.select === 'function') {
            const res = await directory.select(selection)
            if (res?.ok === false) {
              throw new Error(res.error?.message || res.error?.code || 'Failed to switch model.')
            }
            if (options?.forceNotify) notifyModelConfigUpdated()
            return true
          }
        } catch (error) {
          if (options?.forceNotify && error instanceof Error && !error.message.includes('resolved no')) {
            throw error
          }
        }
      }

      const remoteSession = getService<DshRemoteSessionModelLike>('remote.session')
        ?? getService<DshRemoteBusLike>('remote')?.session
      if (!remoteSession || typeof remoteSession.selectModel !== 'function') {
        if (options?.forceNotify) {
          throw new Error('Switching session models is not supported in this environment.')
        }
        return false
      }
      const res = await remoteSession.selectModel({
        sessionId,
        provider: selection.provider,
        model: selection.model,
        ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
      })
      if (res?.ok === false) {
        throw new Error(res.error?.message || res.error?.code || 'Failed to switch model.')
      }
      if (options?.forceNotify) notifyModelConfigUpdated()
      return true
    } catch (error) {
      if (options?.forceNotify) throw error
      return false
    } finally {
      inFlightModelSyncs.delete(syncKey)
    }
  })()

  inFlightModelSyncs.set(syncKey, task)
  return task
}

// Notifies mounted Learning Coach views when the user re-clicks the Learning Coach entry on the left sidebar.
export function notifyLearningCoachReenter(): void {
  for (const listener of learningCoachReenterListeners) {
    listener()
  }
}

// Subscribes to sidebar re-entry events for resetting first-load composer reveals across visits.
export function subscribeLearningCoachReenter(listener: () => void): () => void {
  learningCoachReenterListeners.add(listener)
  return () => {
    learningCoachReenterListeners.delete(listener)
  }
}

// Safely looks up an optional DSH client service from the active Cordis context.
function getService<T>(key: string): T | undefined {
  if (!activeClientCtx) return undefined
  const ctxRecord = activeClientCtx as unknown as {
    get?: (name: string) => unknown
    [prop: string]: unknown
  }
  try {
    if (typeof ctxRecord.get === 'function') {
      const value = ctxRecord.get(key)
      if (value !== undefined) return value as T
    }
  } catch {
    // Fallback to direct property lookup below.
  }
  return ctxRecord[key] as T | undefined
}

// Normalizes a filesystem path by trimming trailing slashes for reliable workspace matching.
export function normalizeFsPath(rawPath: string | undefined | null): string {
  if (!rawPath) return ''
  const trimmed = rawPath.trim()
  if (trimmed === '/' || /^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return trimmed
  }
  return trimmed.replace(/[\\/]+$/, '')
}

// Checks whether a given directory path is already registered in DSH's workspace list.
export function findManagedWorkspaceByPath(
  workspaces: readonly DshWorkspaceView[],
  dirPath: string | undefined | null,
): DshWorkspaceView | undefined {
  const normalized = normalizeFsPath(dirPath)
  if (!normalized) return undefined
  return workspaces.find(ws => normalizeFsPath(ws.path) === normalized)
}

// Registers a directory path into DSH workspace management if it is not already tracked.
export async function ensureWorkspaceManagedInDsh(
  dirPath: string,
  existingWorkspaces: readonly DshWorkspaceView[],
): Promise<DshWorkspaceView | null> {
  const normalized = normalizeFsPath(dirPath)
  if (!normalized) return null
  const existing = findManagedWorkspaceByPath(existingWorkspaces, normalized)
  if (existing) return existing

  const workspacesService = getService<DshWorkspacesServiceLike>('workspaces')
  if (!workspacesService || typeof workspacesService.create !== 'function') {
    return null
  }
  return workspacesService.create({ path: normalized })
}

// Connects or creates a session inside a managed workspace without closing the Learning Coach main panel.
export async function connectSessionInWorkspace(workspaceId: string): Promise<string | null> {
  const uiWorkspace = getService<DshUiWorkspaceServiceLike>('uiWorkspace')
  if (uiWorkspace && typeof uiWorkspace.connectWorkspace === 'function') {
    return uiWorkspace.connectWorkspace(workspaceId)
  }
  const sessionsService = getService<DshSessionsServiceLike>('sessions')
  if (sessionsService && typeof sessionsService.create === 'function') {
    return sessionsService.create({ workspaceId })
  }
  return null
}

// Opens DSH's native host directory picker when available.
export async function pickLocalDirectoryViaDsh(): Promise<string | null> {
  const uiWorkspace = getService<DshUiWorkspaceServiceLike>('uiWorkspace')
  if (!uiWorkspace || typeof uiWorkspace.pickDirectory !== 'function') {
    return null
  }
  return uiWorkspace.pickDirectory()
}

// Lists one local directory level on the DSH host for inline fallback folder browsing.
export async function listHostDirectoryViaDsh(
  dirPath?: string,
): Promise<{ path: string; entries: Array<{ name: string; path: string }> } | null> {
  const uiWorkspace = getService<DshUiWorkspaceServiceLike>('uiWorkspace')
  if (!uiWorkspace || typeof uiWorkspace.listDirectory !== 'function') {
    return null
  }
  const listing = await uiWorkspace.listDirectory(dirPath)
  return {
    path: listing.path,
    entries: listing.entries.filter(item => item.isDirectory !== false),
  }
}

// Retains a DSH session generation for scoped rendering inside `<SessionProvider session={ref}>`.
export function retainDshSession(sessionId: string): DshSessionReference | null {
  const sessionsService = getService<DshSessionsServiceLike>('sessions')
  if (!sessionsService || typeof sessionsService.retain !== 'function') {
    return null
  }
  try {
    return sessionsService.retain(sessionId, { source: 'learningCoach' })
  } catch {
    return null
  }
}

// Activates a native `conversation.view` target (e.g. `chat`, `trajectory`, `context`, `fleet`) for a session.
export function activateNativeConversationView(sessionId: string, viewId: NativeDshViewId): void {
  const uiConversation = getService<DshUiConversationServiceLike>('uiConversation')
  if (!uiConversation || typeof uiConversation.binding !== 'function') return
  try {
    uiConversation.binding(sessionId)?.activate?.(viewId)
  } catch {
    // Ignore views that do not register an explicit assembler target.
  }
}

// Queries which original DSH `conversation.view` IDs are currently registered in `ctx.slots`.
export function getRegisteredConversationViewIds(): ReadonlySet<string> {
  const slots = getService<DshSlotsLookupLike>('slots')
  const ids = new Set<string>()
  if (!slots || typeof slots.entries !== 'function') return ids
  try {
    for (const entry of slots.entries('conversation.view')) {
      if (typeof entry.options?.id === 'string') {
        ids.add(entry.options.id)
      }
    }
  } catch {
    // Slot may not be declared in isolated test environments.
  }
  return ids
}

// Sends a text prompt to a live DSH session via its bound SessionFace.
export async function sendPromptToSession(
  sessionId: string,
  text: string,
  mode: 'queue' | 'steer' = 'queue',
): Promise<void> {
  const trimmed = text.trim()
  if (!trimmed) return
  const sessionsService = getService<DshSessionsServiceLike>('sessions')
  const session = sessionsService?.binding(sessionId)?.session
  if (!session || typeof session.prompt !== 'function') {
    throw new Error('No active session connected. Please select a workspace in the top-right corner first.')
  }
  const result = await session.prompt([{ type: 'text', text: trimmed }], mode)
  if (result && result.ok === false) {
    throw new Error(result.error?.message || 'Failed to send prompt. Please try again.')
  }
}

// Cancels the currently running LLM generation for the bound session.
export async function cancelSessionTurn(sessionId: string): Promise<void> {
  const sessionsService = getService<DshSessionsServiceLike>('sessions')
  const session = sessionsService?.binding(sessionId)?.session
  if (!session || typeof session.cancel !== 'function') return
  await session.cancel()
}

// Extracts only visible assistant text from a DSH conversation snapshot, strictly excluding thinking/reasoning blocks.
export function extractAssistantMarkdownWithoutThinking(
  conversation: DshConversationSnapshot | undefined,
): string {
  if (!conversation) return ''
  // Collect plain text blocks from a heterogeneous content payload while dropping reasoning/thinking items.
  const collectVisibleText = (blocks: readonly DshContentBlock[] | undefined): string => {
    if (!Array.isArray(blocks)) return ''
    return blocks
      .filter((block) => block && block.type !== 'thinking' && block.type !== 'reasoning' && typeof block.text === 'string')
      .map(block => block.text!.trim())
      .filter(Boolean)
      .join('\n\n')
  }

  // Ordered visible assistant response segments assembled from the session transcript.
  const sections: string[] = []
  if (Array.isArray(conversation.nodes)) {
    for (const node of conversation.nodes) {
      // Include only assistant message nodes; skip thinking, tool calls, and system traces.
      const isAssistant = node.kind === 'assistant' || node.role === 'assistant'
      if (!isAssistant) continue
      let text = collectVisibleText(node.blocks)
      if (!text && Array.isArray(node.content)) {
        text = collectVisibleText(node.content)
      } else if (!text && typeof node.content === 'string') {
        text = node.content.trim()
      } else if (!text && typeof node.text === 'string') {
        text = node.text.trim()
      }
      if (text) {
        sections.push(text)
      }
    }
  }

  // Append active streaming assistant answer (still excluding reasoning blocks).
  if (conversation.partialAssistant) {
    const partialText = collectVisibleText(conversation.partialAssistant.blocks)
      || (typeof conversation.partialAssistant.text === 'string' ? conversation.partialAssistant.text.trim() : '')
    if (partialText) {
      sections.push(partialText)
    }
  }

  return sections.join('\n\n---\n\n')
}
