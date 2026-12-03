/**
 * Local Excalidraw Canvas server & bundled Excalidraw MCP server lifecycle manager.
 * Resolves `mcp-excalidraw-server` from plugin dependencies so users only install this DSH plugin.
 * Confines all saved `.excalidraw` scenes and MCP export paths strictly inside the active workspace.
 * @module services/excalidraw-manager
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import net from 'node:net'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedLearningCoachConfig } from '../config.ts'
import { assertSafeRelativePath, resolveNotesRootDir, resolveWorkspaceFilePath } from '../path-guard.ts'

// Node require helper anchored to this module for resolving bundled npm dependencies.
const moduleRequire = createRequire(import.meta.url)

// Maximum wait duration in milliseconds when probing local Excalidraw server readiness.
const STARTUP_READY_TIMEOUT_MS = 15_000
// Polling interval in milliseconds during local Excalidraw startup health checks.
const STARTUP_POLL_INTERVAL_MS = 250

// Runtime snapshot describing the local Excalidraw service and MCP registration state.
export interface ExcalidrawRuntimeStatus {
  // Lifecycle state of the local Excalidraw canvas HTTP server.
  readonly state: 'stopped' | 'starting' | 'running' | 'error'
  // Local HTTP URL serving the Excalidraw web canvas when running.
  readonly url: string | null
  // Local listening TCP port when active.
  readonly port: number | null
  // Currently bound workspace root directory used as EXCALIDRAW_EXPORT_DIR.
  readonly workspacePath: string | null
  // Whether `excalidraw` MCP server is currently registered in DSH `ctx.mcpManager`.
  readonly mcpRegistered: boolean
  // Last error message if startup or registration failed.
  readonly error: string | null
}

// Metadata for one `.excalidraw` scene file inside a workspace.
export interface WorkspaceDiagramRecord {
  // Workspace-relative POSIX path to the `.excalidraw` file.
  readonly relativePath: string
  // Display filename without directory prefix.
  readonly name: string
  // File modification timestamp in epoch milliseconds.
  readonly updatedAt: number
  // File size in bytes.
  readonly size: number
}

// Minimal duck-typed interface for DSH's optional `ctx.mcpManager` service.
interface DshMcpManagerLike {
  // Registers one plugin-owned MCP server for the plugin's lifetime.
  register(
    name: string,
    entry: {
      transport: 'stdio' | 'streamable-http'
      command?: string
      args?: string[]
      env?: Record<string, string>
      cwd?: string
    },
  ): () => void
}

// Resolved file paths for the bundled `mcp-excalidraw-server` entry points.
export interface ResolvedExcalidrawPackagePaths {
  // Absolute path to the local Express + WebSocket Excalidraw canvas server script.
  readonly canvasServerPath: string
  // Absolute path to the MCP stdio server script.
  readonly mcpServerPath: string
}

// Resolves `dist/server.js` and `dist/index.js` from the auto-installed `mcp-excalidraw-server` dependency.
export function resolveBundledExcalidrawPaths(): ResolvedExcalidrawPackagePaths {
  // Entry script resolved from node_modules (`mcp-excalidraw-server/dist/index.js`).
  const mcpServerPath = moduleRequire.resolve('mcp-excalidraw-server')
  // Sibling canvas HTTP + WebSocket server script (`mcp-excalidraw-server/dist/server.js`).
  const canvasServerPath = join(dirname(mcpServerPath), 'server.js')
  return { canvasServerPath, mcpServerPath }
}

// Probes whether a TCP port is currently free on the target local host, falling back to an OS-assigned port.
async function pickAvailablePort(host: string, preferredPort: number): Promise<number> {
  // Helper trying to bind one candidate TCP port briefly and releasing it immediately.
  const tryPort = (candidate: number): Promise<number | null> =>
    new Promise((resolvePort) => {
      // Ephemeral TCP server used purely for port availability probing.
      const probe = net.createServer()
      probe.unref()
      probe.once('error', () => resolvePort(null))
      probe.listen(candidate, host, () => {
        // Bound socket address carrying the assigned port number.
        const addr = probe.address()
        const port = typeof addr === 'object' && addr !== null ? addr.port : candidate
        probe.close(() => resolvePort(port))
      })
    })

  if (preferredPort > 0) {
    // Attempt the configured preferred port first.
    const direct = await tryPort(preferredPort)
    if (direct !== null) {
      return direct
    }
  }

  // Fallback to any OS-assigned free loopback port.
  const fallback = await tryPort(0)
  if (fallback === null) {
    throw new Error(`Unable to allocate a local TCP port on ${host} for Excalidraw.`)
  }
  return fallback
}

// Manages the local Excalidraw canvas subprocess, DSH MCP registration, and workspace `.excalidraw` I/O.
export class ExcalidrawServiceManager {
  // Active Cordis plugin context.
  private readonly ctx: Context
  // Resolved plugin configuration.
  private readonly config: ResolvedLearningCoachConfig
  // Spawned local Excalidraw canvas server child process.
  private child: ChildProcess | null = null
  // Current runtime lifecycle state.
  private state: ExcalidrawRuntimeStatus['state'] = 'stopped'
  // Currently bound TCP port when active.
  private port: number | null = null
  // Currently bound absolute workspace root directory.
  private workspacePath: string | null = null
  // Most recent diagnostic error message.
  private lastError: string | null = null
  // Disposer removing our `excalidraw` registration from DSH `ctx.mcpManager`.
  private disposeMcp: (() => void) | null = null
  // Shared in-flight startup promise preventing duplicate concurrent spawns.
  private startPromise: Promise<ExcalidrawRuntimeStatus> | null = null
  // Whether this manager has been disposed during plugin teardown.
  private disposed = false

  // Constructs a new manager bound to the plugin context and resolved config.
  constructor(ctx: Context, config: ResolvedLearningCoachConfig) {
    this.ctx = ctx
    this.config = config
  }

  // Returns an immutable snapshot of the current local Excalidraw service state.
  getStatus(): ExcalidrawRuntimeStatus {
    // Public local URL computed when a port is bound and the server is running.
    const url = this.state === 'running' && this.port !== null
      ? `http://${this.config.excalidrawHost}:${this.port}`
      : null
    return {
      state: this.state,
      url,
      port: this.port,
      workspacePath: this.workspacePath,
      mcpRegistered: this.disposeMcp !== null,
      error: this.lastError,
    }
  }

  // Starts (or rebinds to a new workspace) the local Excalidraw canvas server and registers its MCP server.
  async ensureStarted(targetWorkspacePath?: string): Promise<ExcalidrawRuntimeStatus> {
    if (this.disposed) {
      return this.getStatus()
    }

    // Normalized absolute workspace directory when supplied by the caller.
    const nextWorkspace = targetWorkspacePath && isAbsolute(targetWorkspacePath)
      ? resolve(targetWorkspacePath)
      : (this.workspacePath ?? process.cwd())

    // Reuse the running instance if it is already healthy on the same workspace.
    if (this.state === 'running' && this.child && this.workspacePath === nextWorkspace) {
      return this.getStatus()
    }

    // Wait for any in-flight start attempt if targeting the same workspace.
    if (this.startPromise && this.workspacePath === nextWorkspace) {
      return this.startPromise
    }

    // Rebind MCP export dir & restart canvas process when switching workspaces.
    if (this.child && this.workspacePath !== nextWorkspace) {
      await this.stopProcessOnly()
    }

    this.workspacePath = nextWorkspace
    this.startPromise = this.launchServer(nextWorkspace).finally(() => {
      this.startPromise = null
    })
    return this.startPromise
  }

  // Spawns the local Excalidraw canvas Express+WS server and polls `/health` until ready.
  private async launchServer(workspaceRoot: string): Promise<ExcalidrawRuntimeStatus> {
    this.state = 'starting'
    this.lastError = null

    try {
      // Locate bundled `mcp-excalidraw-server` scripts from dependencies.
      const { canvasServerPath, mcpServerPath } = resolveBundledExcalidrawPaths()
      // Allocate an available local port on the configured host.
      const port = await pickAvailablePort(this.config.excalidrawHost, this.config.excalidrawPort)
      // Base HTTP URL for health checks and MCP synchronization.
      const serverUrl = `http://${this.config.excalidrawHost}:${port}`

      // Ensure workspace diagrams folder exists before launching.
      const diagramsRoot = this.resolveDiagramsDir(workspaceRoot)
      await mkdir(diagramsRoot, { recursive: true })

      // Child process environment restricting exports strictly to the active workspace.
      const childEnv: NodeJS.ProcessEnv = {
        ...process.env,
        HOST: this.config.excalidrawHost,
        PORT: String(port),
        EXPRESS_SERVER_URL: serverUrl,
        ENABLE_CANVAS_SYNC: 'true',
        EXCALIDRAW_NO_AUTOSTART: '1',
        EXCALIDRAW_EXPORT_DIR: workspaceRoot,
      }

      // Launch the local Excalidraw canvas server in a detached-stdio child Node process.
      const proc = spawn(process.execPath, [canvasServerPath], {
        cwd: workspaceRoot,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      this.child = proc
      this.port = port

      // Capture recent stderr text for actionable diagnostics on failure.
      let stderrTail = ''
      proc.stderr?.on('data', (chunk: Buffer) => {
        stderrTail = `${stderrTail}${chunk.toString('utf8')}`.slice(-1200)
      })

      proc.once('exit', (code, signal) => {
        if (this.child === proc) {
          this.child = null
          if (!this.disposed && this.state !== 'stopped') {
            this.state = 'error'
            this.lastError = stderrTail.trim()
              || `Excalidraw service exited unexpectedly (code=${String(code)}, signal=${String(signal)}).`
          }
        }
      })

      // Poll the local `/health` endpoint until responsive or timeout expires.
      const deadline = Date.now() + STARTUP_READY_TIMEOUT_MS
      let healthy = false
      while (Date.now() < deadline && !this.disposed && this.child === proc) {
        try {
          const response = await fetch(`${serverUrl}/health`, {
            signal: AbortSignal.timeout(1000),
          })
          if (response.ok) {
            healthy = true
            break
          }
        } catch {
          // Server is still binding; retry after polling interval.
        }
        await new Promise(resolveWait => setTimeout(resolveWait, STARTUP_POLL_INTERVAL_MS))
      }

      if (!healthy) {
        await this.stopProcessOnly()
        throw new Error(stderrTail.trim() || `Timed out waiting for local Excalidraw server at ${serverUrl}.`)
      }

      this.state = 'running'
      this.lastError = null

      // Register or re-register the bundled Excalidraw MCP stdio server into DSH.
      if (this.config.excalidrawMcpEnabled) {
        this.registerMcpServer(mcpServerPath, serverUrl, workspaceRoot)
      }

      return this.getStatus()
    } catch (error) {
      this.state = 'error'
      this.lastError = error instanceof Error ? error.message : String(error)
      return this.getStatus()
    }
  }

  // Re-attempts MCP registration when DSH mounts `ctx.mcpManager` after startup.
  syncMcpRegistration(): void {
    if (!this.config.excalidrawMcpEnabled || this.state !== 'running' || this.port === null || !this.workspacePath) {
      return
    }
    try {
      const { mcpServerPath } = resolveBundledExcalidrawPaths()
      const serverUrl = `http://${this.config.excalidrawHost}:${this.port}`
      this.registerMcpServer(mcpServerPath, serverUrl, this.workspacePath)
    } catch {
      // Non-fatal if package resolution fails in mock test environments.
    }
  }

  // Registers the bundled Excalidraw MCP server with DSH's `ctx.mcpManager` when present.
  private registerMcpServer(mcpServerPath: string, serverUrl: string, workspaceRoot: string): void {
    // Release any previous registration before registering with updated port/workspace.
    if (this.disposeMcp) {
      try {
        this.disposeMcp()
      } catch {
        // Ignore teardown races if mcpManager already disposed.
      }
      this.disposeMcp = null
    }

    // Optional DSH MCP server manager resolved dynamically from Cordis context.
    const mcpManager = this.ctx.get('mcpManager' as never) as DshMcpManagerLike | undefined
    if (!mcpManager || typeof mcpManager.register !== 'function') {
      return
    }

    try {
      this.disposeMcp = mcpManager.register('excalidraw', {
        transport: 'stdio',
        command: process.execPath,
        args: [mcpServerPath],
        cwd: workspaceRoot,
        env: {
          EXPRESS_SERVER_URL: serverUrl,
          ENABLE_CANVAS_SYNC: 'true',
          EXCALIDRAW_NO_AUTOSTART: '1',
          EXCALIDRAW_EXPORT_DIR: workspaceRoot,
        },
      })
    } catch {
      // Ignore duplicate server name collisions if the user already configured an `excalidraw` MCP server.
      this.disposeMcp = null
    }
  }

  // Resolves `<workspaceRoot>/<notesDir>/<diagramsDir>` with strict workspace path confinement.
  resolveDiagramsDir(workspaceRoot: string): string {
    // Confined notes root directory inside workspace.
    const notesRoot = resolveNotesRootDir(workspaceRoot, this.config.notesDir)
    assertSafeRelativePath(this.config.diagramsDir, 'diagramsDir')
    return resolve(notesRoot, this.config.diagramsDir)
  }

  // Lists all `.excalidraw` scene files stored inside the active workspace's diagrams folder.
  async listWorkspaceDiagrams(workspaceRoot: string): Promise<WorkspaceDiagramRecord[]> {
    // Confined diagrams folder inside the selected workspace.
    const diagramsRoot = this.resolveDiagramsDir(workspaceRoot)
    try {
      const entries = await readdir(diagramsRoot, { withFileTypes: true })
      // Accumulated metadata rows for valid `.excalidraw` files.
      const records: WorkspaceDiagramRecord[] = []
      for (const entry of entries) {
        if (!entry.isFile() || extname(entry.name).toLowerCase() !== '.excalidraw') continue
        // Absolute path of the diagram file.
        const fullPath = join(diagramsRoot, entry.name)
        // Filesystem stats for timestamp and byte length.
        const info = await stat(fullPath)
        // Normalized workspace-relative POSIX path.
        const relativePath = `${this.config.notesDir.replace(/\\/g, '/')}/${this.config.diagramsDir.replace(/\\/g, '/')}/${entry.name}`
        records.push({
          relativePath,
          name: entry.name,
          updatedAt: info.mtimeMs,
          size: info.size,
        })
      }
      return records.sort((a, b) => b.updatedAt - a.updatedAt)
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return []
      }
      throw error
    }
  }

  // Fetches current elements from the live local Excalidraw server and saves a `.excalidraw` file strictly inside the workspace.
  async saveCurrentSceneToWorkspace(
    workspaceRoot: string,
    fileNameInput: string,
  ): Promise<{ readonly relativePath: string; readonly elementCount: number }> {
    // Ensure service is running before reading live canvas elements.
    const status = await this.ensureStarted(workspaceRoot)
    if (status.state !== 'running' || !status.url) {
      throw new Error(status.error || 'Local Excalidraw service is not running.')
    }

    // Sanitize filename to a single safe `.excalidraw` filename without path separators.
    const cleanBase = basename(fileNameInput.trim() || 'diagram').replace(/[<>:"/\\|?*\0]+/g, '-')
    // Final filename guaranteed to end with `.excalidraw`.
    const finalName = cleanBase.endsWith('.excalidraw') ? cleanBase : `${cleanBase}.excalidraw`
    // Workspace-relative POSIX path inside `<notesDir>/<diagramsDir>`.
    const relPath = `${this.config.notesDir}/${this.config.diagramsDir}/${finalName}`
    // Confined absolute & relative paths verified by path-guard.
    const confined = resolveWorkspaceFilePath(workspaceRoot, relPath)

    // Query live elements from the local Excalidraw Express server.
    const response = await fetch(`${status.url}/api/elements`, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) {
      throw new Error(`Failed to fetch elements from local Excalidraw server (HTTP ${response.status}).`)
    }
    const payload = await response.json() as { elements?: unknown[] }
    // Current live canvas elements array.
    const sceneElements = Array.isArray(payload.elements) ? payload.elements : []

    // Standard `.excalidraw` JSON document structure compatible with Excalidraw desktop/web.
    const excalidrawDoc = {
      type: 'excalidraw',
      version: 2,
      source: 'dsh-general-knowledge-assist',
      elements: sceneElements,
      appState: {
        gridSize: null,
        viewBackgroundColor: '#ffffff',
      },
      files: {},
    }

    await mkdir(dirname(confined.absolutePath), { recursive: true })
    await writeFile(confined.absolutePath, `${JSON.stringify(excalidrawDoc, null, 2)}\n`, 'utf8')
    return { relativePath: confined.workspaceRelativePath, elementCount: sceneElements.length }
  }

  // Loads a confined workspace `.excalidraw` file and pushes its elements live into the local Excalidraw canvas.
  async loadSceneFromWorkspace(
    workspaceRoot: string,
    relativePath: string,
  ): Promise<{ readonly relativePath: string; readonly elementCount: number }> {
    // Confined path guaranteed to stay inside `workspaceRoot`.
    const confined = resolveWorkspaceFilePath(workspaceRoot, relativePath)
    // Raw UTF-8 JSON content of the `.excalidraw` file.
    const raw = await readFile(confined.absolutePath, 'utf8')
    // Parsed Excalidraw document payload.
    const parsed = JSON.parse(raw) as { elements?: unknown[] }
    // Extracted elements array (fallback to empty array when blank).
    const elements = Array.isArray(parsed.elements) ? parsed.elements : []

    // Ensure local Excalidraw server is live before pushing elements.
    const status = await this.ensureStarted(workspaceRoot)
    if (status.state !== 'running' || !status.url) {
      throw new Error(status.error || 'Local Excalidraw service is not running.')
    }

    // Push elements into the local Express+WebSocket canvas server.
    const response = await fetch(`${status.url}/api/elements/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ elements, timestamp: new Date().toISOString() }),
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      throw new Error(`Failed to sync scene into local Excalidraw server (HTTP ${response.status}).`)
    }

    return { relativePath: confined.workspaceRelativePath, elementCount: elements.length }
  }

  // Triggers a backend sync (`POST /api/elements/sync`) on the running local Excalidraw server.
  async syncLiveCanvas(
    workspaceRoot?: string,
  ): Promise<{ readonly count: number; readonly syncedAt: string; readonly beforeCount: number; readonly afterCount: number }> {
    // Ensure local Excalidraw server is live before syncing.
    const status = await this.ensureStarted(workspaceRoot)
    if (status.state !== 'running' || !status.url) {
      throw new Error(status.error || 'Local Excalidraw service is not running.')
    }
    // Fetch current elements snapshot so sync preserves existing live scene state.
    const listRes = await fetch(`${status.url}/api/elements`, { signal: AbortSignal.timeout(5000) })
    if (!listRes.ok) {
      throw new Error(`Failed to fetch elements from local Excalidraw server (HTTP ${listRes.status}).`)
    }
    const listPayload = await listRes.json() as { elements?: unknown[] }
    // Current live canvas elements array.
    const liveElements = Array.isArray(listPayload.elements) ? listPayload.elements : []

    // Submit elements to `/api/elements/sync` to checkpoint and broadcast `elements_synced`.
    const syncRes = await fetch(`${status.url}/api/elements/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ elements: liveElements, timestamp: new Date().toISOString() }),
      signal: AbortSignal.timeout(5000),
    })
    if (!syncRes.ok) {
      throw new Error(`Failed to sync local Excalidraw canvas (HTTP ${syncRes.status}).`)
    }
    const syncPayload = await syncRes.json() as {
      count?: number
      syncedAt?: string
      beforeCount?: number
      afterCount?: number
    }
    return {
      count: typeof syncPayload.count === 'number' ? syncPayload.count : liveElements.length,
      syncedAt: typeof syncPayload.syncedAt === 'string' ? syncPayload.syncedAt : new Date().toISOString(),
      beforeCount: typeof syncPayload.beforeCount === 'number' ? syncPayload.beforeCount : liveElements.length,
      afterCount: typeof syncPayload.afterCount === 'number' ? syncPayload.afterCount : liveElements.length,
    }
  }

  // Clears all elements on the live local Excalidraw canvas to start a fresh drawing.
  async clearLiveCanvas(workspaceRoot?: string): Promise<{ readonly count: number }> {
    const status = await this.ensureStarted(workspaceRoot)
    if (status.state !== 'running' || !status.url) {
      throw new Error(status.error || 'Local Excalidraw service is not running.')
    }
    const response = await fetch(`${status.url}/api/elements/clear`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) {
      throw new Error(`Failed to clear local Excalidraw canvas (HTTP ${response.status}).`)
    }
    const payload = await response.json().catch(() => ({})) as { count?: number }
    return { count: typeof payload.count === 'number' ? payload.count : 0 }
  }

  // Gracefully terminates the child Excalidraw server process without marking the manager permanently disposed.
  private async stopProcessOnly(): Promise<void> {
    const proc = this.child
    this.child = null
    this.port = null
    this.state = 'stopped'
    if (!proc || proc.killed) return

    await new Promise<void>((resolveStop) => {
      // Safety timer ensuring shutdown cannot hang indefinitely.
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL')
        } catch {
          // Process already exited.
        }
        resolveStop()
      }, 2500)
      timer.unref()

      proc.once('exit', () => {
        clearTimeout(timer)
        resolveStop()
      })
      try {
        proc.kill('SIGTERM')
      } catch {
        clearTimeout(timer)
        resolveStop()
      }
    })
  }

  // Disposes the MCP registration and terminates the local Excalidraw child process on plugin unload.
  async dispose(): Promise<void> {
    this.disposed = true
    if (this.disposeMcp) {
      try {
        this.disposeMcp()
      } catch {
        // Ignore teardown errors.
      }
      this.disposeMcp = null
    }
    await this.stopProcessOnly()
  }
}
