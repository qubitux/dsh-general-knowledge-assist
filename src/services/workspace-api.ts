/**
 * Host HTTP API routes mounted on DSH's `ctx.webServer` under `/api/learning-coach/...`.
 * Exposes workspace-confined Markdown note CRUD and local Excalidraw lifecycle/scene sync endpoints.
 * @module services/workspace-api
 */

import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ResolvedLearningCoachConfig } from '../config.ts'
import { PathBoundaryError } from '../errors.ts'
import { resolveWorkspaceFilePath } from '../path-guard.ts'
import type { ExcalidrawServiceManager } from './excalidraw-manager.ts'

// Base URL prefix for all Learning Coach HTTP API endpoints.
export const LEARNING_COACH_API_PREFIX = '/api/learning-coach' as const

// Maximum JSON request body size accepted by API routes (2 MB).
const MAX_BODY_BYTES = 2 * 1024 * 1024
// Maximum recursive directory scan depth when discovering Markdown files in a workspace.
const MAX_SCAN_DEPTH = 4
// Directory names ignored during workspace Markdown file discovery.
const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'lib', '.next', '.turbo', 'coverage'])

// Minimal duck-typed interface for DSH's optional `ctx.webServer` service.
interface DshWebServerLike {
  // Registers an HTTP prefix or exact route handler and returns a disposer.
  register(route: {
    kind: 'exact' | 'prefix'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
}

// Minimal duck-typed interface for DSH Host's optional `ctx.llm` model registry.
interface DshHostLlmLike {
  listProviders?(): ReadonlyArray<{ id: string; name?: string }>
  listModels?(providerId: string): Promise<ReadonlyArray<{ id: string; name?: string }>>
  resolveModelInfo?(
    providerId: string,
    modelId: string,
  ): Promise<{
    reasoning?: {
      efforts: ReadonlyArray<{ id: string; name?: string }>
      defaultEffort?: string
    }
  }>
}

// Minimal duck-typed interface for DSH Host's optional `ctx.agentDefaultModel` service.
interface DshHostDefaultModelLike {
  currentSelection?(): { provider?: string; model?: string; reasoningEffort?: string } | undefined
}

// Metadata row returned for each discovered Markdown document inside a workspace.
export interface WorkspaceMarkdownRecord {
  // Workspace-relative POSIX path.
  readonly relativePath: string
  // Display filename without directory prefix.
  readonly name: string
  // Modification timestamp in epoch milliseconds.
  readonly updatedAt: number
  // File size in bytes.
  readonly size: number
}

// Writes a UTF-8 JSON response with no-store cache headers.
function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  // Serialized JSON response string.
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

// Reads and parses a bounded UTF-8 JSON request body from an IncomingMessage.
async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  // Accumulated incoming binary chunks.
  const chunks: Buffer[] = []
  // Total received byte count for payload limit enforcement.
  let totalBytes = 0

  for await (const rawChunk of req) {
    // Normalized Buffer chunk.
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk)
    totalBytes += chunk.length
    if (totalBytes > MAX_BODY_BYTES) {
      throw new Error('Request payload exceeds 2 MB limit.')
    }
    chunks.push(chunk)
  }

  if (chunks.length === 0) return {}
  // Parsed JSON body object.
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {}
}

// Validates that the caller supplied an absolute existing workspace root directory.
function requireWorkspaceRoot(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim().length === 0 || !isAbsolute(raw.trim()) || raw.includes('\0')) {
    throw new PathBoundaryError('A valid absolute workspace path (workspace) is required.')
  }
  return resolve(raw.trim())
}

// Recursively discovers Markdown (`.md`) files inside a workspace, prioritizing `notesDir` first.
export async function listWorkspaceMarkdownFiles(
  workspaceRoot: string,
  notesDir: string,
): Promise<WorkspaceMarkdownRecord[]> {
  // Canonical workspace root path.
  const canonicalRoot = requireWorkspaceRoot(workspaceRoot)
  // Normalized notesDir prefix for priority sorting.
  const notesPrefix = `${notesDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')}/`
  // Collected Markdown file metadata rows.
  const results: WorkspaceMarkdownRecord[] = []

  // Depth-bounded recursive directory walker strictly confined to `canonicalRoot`.
  const walk = async (currentDir: string, depth: number): Promise<void> => {
    if (depth > MAX_SCAN_DEPTH || results.length >= 200) return
    let entries
    try {
      entries = await readdir(currentDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (results.length >= 200) break
      if (entry.name.startsWith('.') && entry.name !== '.') continue
      // Absolute entry path under currentDir.
      const fullPath = join(currentDir, entry.name)
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) {
          await walk(fullPath, depth + 1)
        }
      } else if (entry.isFile() && extname(entry.name).toLowerCase() === '.md') {
        try {
          const info = await stat(fullPath)
          const rel = relative(canonicalRoot, fullPath).split(sep).join('/')
          results.push({
            relativePath: rel,
            name: entry.name,
            updatedAt: info.mtimeMs,
            size: info.size,
          })
        } catch {
          // Ignore transient files deleted mid-scan.
        }
      }
    }
  }

  await walk(canonicalRoot, 0)

  // Sort course notes inside `notesDir` ahead of other workspace Markdown files, then by newest update.
  return results.sort((a, b) => {
    const aInNotes = a.relativePath.startsWith(notesPrefix) ? 0 : 1
    const bInNotes = b.relativePath.startsWith(notesPrefix) ? 0 : 1
    if (aInNotes !== bInNotes) return aInNotes - bInNotes
    return b.updatedAt - a.updatedAt
  })
}

// Mounts all `/api/learning-coach/...` HTTP routes onto DSH's `ctx.webServer` if available.
export function registerWorkspaceApi(
  ctx: Context,
  config: ResolvedLearningCoachConfig,
  excalidrawManager: ExcalidrawServiceManager,
): (() => void) | undefined {
  // Optional DSH web server service resolved from Cordis context.
  const webServer = ctx.get('webServer' as never) as DshWebServerLike | undefined
  if (!webServer || typeof webServer.register !== 'function') {
    return undefined
  }

  return webServer.register({
    kind: 'prefix',
    path: LEARNING_COACH_API_PREFIX,
    handler: async (req: IncomingMessage, res: ServerResponse) => {
      try {
        // Parsed request URL relative to placeholder localhost origin.
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        // Sub-path beneath `/api/learning-coach`.
        const subPath = url.pathname.slice(LEARNING_COACH_API_PREFIX.length) || '/'
        // Uppercase HTTP method.
        const method = (req.method ?? 'GET').toUpperCase()

        // 1. Excalidraw service status.
        if (method === 'GET' && subPath === '/excalidraw/status') {
          sendJson(res, 200, { ok: true, status: excalidrawManager.getStatus() })
          return
        }

        // 2. Start or rebind the local Excalidraw service to the active workspace.
        if (method === 'POST' && subPath === '/excalidraw/start') {
          const body = await readJsonBody(req)
          const workspace = typeof body.workspace === 'string' && body.workspace.trim().length > 0
            ? requireWorkspaceRoot(body.workspace)
            : undefined
          const status = await excalidrawManager.ensureStarted(workspace)
          sendJson(res, 200, { ok: status.state === 'running', status })
          return
        }

        // 3. List `.excalidraw` files inside the active workspace.
        if (method === 'GET' && subPath === '/excalidraw/files') {
          const workspace = requireWorkspaceRoot(url.searchParams.get('workspace'))
          const files = await excalidrawManager.listWorkspaceDiagrams(workspace)
          sendJson(res, 200, { ok: true, files })
          return
        }

        // 4. Save the current live Excalidraw scene into the active workspace.
        if (method === 'POST' && subPath === '/excalidraw/save') {
          const body = await readJsonBody(req)
          const workspace = requireWorkspaceRoot(body.workspace)
          const fileName = typeof body.fileName === 'string' ? body.fileName : 'diagram.excalidraw'
          const saved = await excalidrawManager.saveCurrentSceneToWorkspace(workspace, fileName)
          sendJson(res, 200, { ok: true, ...saved })
          return
        }

        // 5. Load a workspace `.excalidraw` scene into the live local canvas.
        if (method === 'POST' && subPath === '/excalidraw/load') {
          const body = await readJsonBody(req)
          const workspace = requireWorkspaceRoot(body.workspace)
          const filePath = typeof body.path === 'string' ? body.path : ''
          const loaded = await excalidrawManager.loadSceneFromWorkspace(workspace, filePath)
          sendJson(res, 200, { ok: true, ...loaded })
          return
        }

        // 6. Sync live Excalidraw elements with the local backend (`POST /api/elements/sync`).
        if (method === 'POST' && subPath === '/excalidraw/sync') {
          const body = await readJsonBody(req)
          const workspace = typeof body.workspace === 'string' && body.workspace.trim().length > 0
            ? requireWorkspaceRoot(body.workspace)
            : undefined
          const synced = await excalidrawManager.syncLiveCanvas(workspace)
          sendJson(res, 200, { ok: true, ...synced })
          return
        }

        // 7. Clear the live Excalidraw canvas (`DELETE /api/elements/clear`).
        if (method === 'POST' && subPath === '/excalidraw/clear') {
          const body = await readJsonBody(req)
          const workspace = typeof body.workspace === 'string' && body.workspace.trim().length > 0
            ? requireWorkspaceRoot(body.workspace)
            : undefined
          const cleared = await excalidrawManager.clearLiveCanvas(workspace)
          sendJson(res, 200, { ok: true, ...cleared })
          return
        }

        // 7. List Markdown files inside the active workspace.
        if (method === 'GET' && subPath === '/notes/list') {
          const workspace = requireWorkspaceRoot(url.searchParams.get('workspace'))
          const files = await listWorkspaceMarkdownFiles(workspace, config.notesDir)
          sendJson(res, 200, { ok: true, files, notesDir: config.notesDir })
          return
        }

        // 8. Read a confined workspace Markdown file.
        if (method === 'GET' && subPath === '/notes/read') {
          const workspace = requireWorkspaceRoot(url.searchParams.get('workspace'))
          const filePath = url.searchParams.get('path') ?? ''
          const confined = resolveWorkspaceFilePath(workspace, filePath)
          const content = await readFile(confined.absolutePath, 'utf8')
          sendJson(res, 200, { ok: true, relativePath: confined.workspaceRelativePath, content })
          return
        }

        // 9. Create or overwrite a Markdown file strictly inside the active workspace.
        if (method === 'POST' && subPath === '/notes/write') {
          const body = await readJsonBody(req)
          const workspace = requireWorkspaceRoot(body.workspace)
          const rawPath = typeof body.path === 'string' ? body.path.trim() : ''
          const content = typeof body.content === 'string' ? body.content : ''
          const finalPath = rawPath.toLowerCase().endsWith('.md') ? rawPath : `${rawPath}.md`
          const confined = resolveWorkspaceFilePath(workspace, finalPath)
          await mkdir(dirname(confined.absolutePath), { recursive: true })
          await writeFile(confined.absolutePath, content, 'utf8')
          sendJson(res, 200, { ok: true, relativePath: confined.workspaceRelativePath })
          return
        }

        // 10. List user-configured LLMs and global last-selected default model from DSH Host services.
        if (method === 'GET' && subPath === '/models') {
          const llm = ctx.get('llm' as never) as DshHostLlmLike | undefined
          const defaultModel = ctx.get('agentDefaultModel' as never) as DshHostDefaultModelLike | undefined
          const currentDefault = defaultModel?.currentSelection?.()
          const groups: Array<{
            id: string
            name: string
            models: Array<{
              id: string
              name: string
              reasoning?: { efforts: Array<{ id: string; name: string }>; defaultEffort?: string }
            }>
          }> = []
          if (llm && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function') {
            for (const provider of llm.listProviders()) {
              try {
                const listed = await llm.listModels(provider.id)
                const models = await Promise.all(listed.map(async (item) => {
                  let reasoning: { efforts: Array<{ id: string; name: string }>; defaultEffort?: string } | undefined
                  if (typeof llm.resolveModelInfo === 'function') {
                    try {
                      const resolved = await llm.resolveModelInfo(provider.id, item.id)
                      if (resolved?.reasoning) {
                        reasoning = {
                          efforts: resolved.reasoning.efforts.map(e => ({ id: e.id, name: e.name || e.id })),
                          ...(resolved.reasoning.defaultEffort ? { defaultEffort: resolved.reasoning.defaultEffort } : {}),
                        }
                      }
                    } catch {
                      // Non-fatal: keep base model entry when reasoning metadata is unavailable.
                    }
                  }
                  return { id: item.id, name: item.name || item.id, ...(reasoning ? { reasoning } : {}) }
                }))
                if (models.length > 0) {
                  groups.push({ id: provider.id, name: provider.name || provider.id, models })
                }
              } catch {
                // Skip isolated provider load failures so remaining providers stay available.
              }
            }
          }
          sendJson(res, 200, { ok: true, default: currentDefault ?? null, groups })
          return
        }

        sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${method} ${subPath}` })
      } catch (error) {
        const statusCode = error instanceof PathBoundaryError ? 400 : 500
        const message = error instanceof Error ? error.message : String(error)
        sendJson(res, statusCode, { ok: false, error: message })
      }
    },
  })
}
