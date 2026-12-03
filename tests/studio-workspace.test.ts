/**
 * Verification suite for the Learning Coach frontend studio utilities, DSH workspace bridge,
 * workspace-confined HTTP APIs, and local Excalidraw + MCP lifecycle manager.
 */

import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ExcalidrawServiceManager,
  LEARNING_COACH_API_PREFIX,
  registerWorkspaceApi,
  resolveBundledExcalidrawPaths,
  resolveConfig,
} from '../src/index.ts'
import {
  ensureWorkspaceManagedInDsh,
  extractAssistantMarkdownWithoutThinking,
  getClientBridgeContext,
  notifyLearningCoachReenter,
  setClientBridgeContext,
  subscribeLearningCoachReenter,
  subscribeModelConfigUpdates,
  syncSessionModel,
} from '../src/client/services/dsh-bridge.ts'
import { getModels } from '../utils/getModels.ts'
import { DEFAULT_EXCALIDRAW_SYSTEM_PROMPT } from '../src/client/components/ExcalidrawStudioView.tsx'
import { FIRST_LOAD_REVEAL_MS } from '../src/client/components/LearningCoachWorkspace.tsx'
import { composeOutgoingPrompt } from '../src/client/components/ModelComposerBar.tsx'
import { DEFAULT_TEXT_SYSTEM_PROMPT } from '../src/client/components/TextStudioView.tsx'
import { DEFAULT_CLIENT_LOCALE, UI_LABELS, getClientLocale, setClientLocale, t } from '../src/client/i18n.ts'
import { parseMarkdownHeadings } from '../src/client/utils/markdown-outline.tsx'

// Helper simulating an HTTP request against our registered DSH WebServer route handler.
async function invokeMockRoute(
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  // Synthetic readable stream carrying optional JSON body bytes.
  const req = new EventEmitter() as IncomingMessage & {
    [Symbol.asyncIterator]: () => AsyncGenerator<Buffer, void, unknown>
  }
  req.method = method
  req.url = url
  req[Symbol.asyncIterator] = async function* () {
    if (body !== undefined) {
      yield Buffer.from(JSON.stringify(body), 'utf8')
    }
  }

  // Recorded HTTP status code and response payload text.
  let status = 200
  let rawText = ''
  const res = {
    writeHead(code: number) {
      status = code
      return this
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        rawText += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk
      }
      return this
    },
  } as unknown as ServerResponse

  await handler(req, res)
  return { status, json: JSON.parse(rawText) as Record<string, unknown> }
}

describe('Learning Coach Studio utilities and workspace services', () => {
  // Temporary workspaces queued for cleanup after each test.
  const tempDirs: string[] = []

  afterEach(async () => {
    setClientBridgeContext(null)
    setClientLocale(DEFAULT_CLIENT_LOCALE)
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('builds a multi-level Markdown heading tree and ignores headings inside fenced code blocks', () => {
    // Sample Markdown containing nested headings, duplicate labels, and fenced comments.
    const sample = [
      '# Computer Networks',
      '## Application Layer',
      '### HTTP Protocol',
      '```bash',
      '# Not a heading',
      '```',
      '### DNS Resolution',
      '## Transport Layer',
      '### HTTP Protocol',
    ].join('\n')

    const { flat, tree } = parseMarkdownHeadings(sample)

    expect(flat).toHaveLength(6)
    expect(tree).toHaveLength(1)
    expect(tree[0]?.text).toBe('Computer Networks')
    expect(tree[0]?.children.map(node => node.text)).toEqual(['Application Layer', 'Transport Layer'])
    expect(tree[0]?.children[0]?.children.map(node => node.text)).toEqual(['HTTP Protocol', 'DNS Resolution'])
    // Duplicate heading labels receive distinct deterministic anchor IDs.
    expect(flat[2]?.id).not.toBe(flat[5]?.id)
  })

  it('strips model thinking/reasoning blocks when assembling text view output', () => {
    // Simulated conversation snapshot mixing reasoning blocks and visible assistant text.
    const markdown = extractAssistantMarkdownWithoutThinking({
      nodes: [
        {
          kind: 'user',
          text: 'Explain the TCP three-way handshake',
        },
        {
          kind: 'assistant',
          blocks: [
            { type: 'thinking', text: 'Internal chain-of-thought that must stay hidden.' },
            { type: 'reasoning', text: 'More hidden reasoning.' },
            { type: 'text', text: '# TCP Three-Way Handshake\n\n## First Handshake\nSend SYN.' },
          ],
        },
      ],
      partialAssistant: {
        blocks: [
          { type: 'thinking', text: 'Hidden streaming thought.' },
          { type: 'text', text: '## Second Handshake\nReply with SYN-ACK.' },
        ],
      },
    })

    expect(markdown).toContain('# TCP Three-Way Handshake')
    expect(markdown).toContain('## Second Handshake')
    expect(markdown).not.toContain('Internal chain-of-thought')
    expect(markdown).not.toContain('More hidden reasoning')
    expect(markdown).not.toContain('Hidden streaming thought')
  })

  it('auto-registers an unmanaged session workspace into DSH workspace management', async () => {
    // Spy recording `workspaces.create({ path })` invocations.
    const createWorkspace = vi.fn(async ({ path }: { path: string }) => ({
      workspaceId: 'ws-new',
      title: 'rust-study',
      path,
      sessionIds: [],
    }))
    setClientBridgeContext({
      get(key: string) {
        if (key === 'workspaces') return { create: createWorkspace }
        return undefined
      },
    } as unknown as Context)

    // Existing DSH managed workspace list without `/tmp/rust-study`.
    const existing = [
      { workspaceId: 'ws-1', title: 'default', path: '/tmp/default', sessionIds: [] },
    ]

    const added = await ensureWorkspaceManagedInDsh('/tmp/rust-study/', existing)
    expect(createWorkspace).toHaveBeenCalledWith({ path: '/tmp/rust-study' })
    expect(added?.workspaceId).toBe('ws-new')

    // Calling again for an already-managed path reuses it without duplicate creation.
    const reused = await ensureWorkspaceManagedInDsh('/tmp/default', existing)
    expect(createWorkspace).toHaveBeenCalledTimes(1)
    expect(reused?.workspaceId).toBe('ws-1')
  })

  it('confines note creation and reading strictly inside the active workspace via HTTP API', async () => {
    const workspaceDir = await mkdtemp(join(tmpdir(), 'lc-notes-api-'))
    tempDirs.push(workspaceDir)

    const ctx = new Context()
    let registeredHandler: ((req: IncomingMessage, res: ServerResponse) => void | Promise<void>) | null = null
    ctx.provide('webServer' as never)
    ctx.set('webServer' as never, {
      register(route: { path: string; handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void> }) {
        expect(route.path).toBe(LEARNING_COACH_API_PREFIX)
        registeredHandler = route.handler
        return () => {}
      },
    } as never)

    const config = resolveConfig({ excalidrawAutoStart: false })
    const manager = new ExcalidrawServiceManager(ctx, config)
    const disposeApi = registerWorkspaceApi(ctx, config, manager)
    expect(registeredHandler).not.toBeNull()

    // Writing a valid workspace-relative note succeeds inside the chosen workspace.
    const writeRes = await invokeMockRoute(
      registeredHandler!,
      'POST',
      `${LEARNING_COACH_API_PREFIX}/notes/write`,
      {
        workspace: workspaceDir,
        path: 'edu-notes/lesson-1.md',
        content: '# Lesson 1\n\n## Overview\nHello workspace',
      },
    )
    expect(writeRes.status).toBe(200)
    expect(writeRes.json.relativePath).toBe('edu-notes/lesson-1.md')
    expect(await readFile(join(workspaceDir, 'edu-notes/lesson-1.md'), 'utf8')).toContain('Hello workspace')

    // Listing and reading return the persisted note.
    const listRes = await invokeMockRoute(
      registeredHandler!,
      'GET',
      `${LEARNING_COACH_API_PREFIX}/notes/list?workspace=${encodeURIComponent(workspaceDir)}`,
    )
    expect(listRes.status).toBe(200)
    expect((listRes.json.files as Array<{ relativePath: string }>).map(f => f.relativePath)).toContain(
      'edu-notes/lesson-1.md',
    )

    // Path traversal escaping the workspace must be rejected with HTTP 400.
    const escapeRes = await invokeMockRoute(
      registeredHandler!,
      'POST',
      `${LEARNING_COACH_API_PREFIX}/notes/write`,
      {
        workspace: workspaceDir,
        path: '../outside-workspace.md',
        content: 'blocked',
      },
    )
    expect(escapeRes.status).toBe(400)
    expect(escapeRes.json.ok).toBe(false)

    disposeApi?.()
    await manager.dispose()
  })

  it('resolves bundled Excalidraw dependencies and manages local server + MCP registration', async () => {
    const workspaceDir = await mkdtemp(join(tmpdir(), 'lc-excalidraw-mgr-'))
    tempDirs.push(workspaceDir)

    const resolved = resolveBundledExcalidrawPaths()
    expect(resolved.mcpServerPath).toContain('mcp-excalidraw-server')
    expect(resolved.canvasServerPath).toContain('server.js')

    const ctx = new Context()
    const mcpCalls: Array<{ name: string; entry: Record<string, unknown> }> = []
    const mcpDisposeSpy = vi.fn()
    ctx.provide('mcpManager' as never)
    ctx.set('mcpManager' as never, {
      register(name: string, entry: Record<string, unknown>) {
        mcpCalls.push({ name, entry })
        return mcpDisposeSpy
      },
    } as never)

    const config = resolveConfig({ excalidrawPort: 0, excalidrawMcpEnabled: true })
    const manager = new ExcalidrawServiceManager(ctx, config)
    try {
      const status = await manager.ensureStarted(workspaceDir)
      expect(status.state).toBe('running')
      expect(status.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
      expect(status.mcpRegistered).toBe(true)
      expect(mcpCalls).toHaveLength(1)
      expect(mcpCalls[0]?.name).toBe('excalidraw')
      expect((mcpCalls[0]?.entry.env as Record<string, string>).EXCALIDRAW_EXPORT_DIR).toBe(workspaceDir)

      // Save and reload an `.excalidraw` scene strictly inside the workspace.
      const saved = await manager.saveCurrentSceneToWorkspace(workspaceDir, 'architecture')
      expect(saved.relativePath).toBe('edu-notes/diagrams/architecture.excalidraw')
      const files = await manager.listWorkspaceDiagrams(workspaceDir)
      expect(files.map(f => f.relativePath)).toContain('edu-notes/diagrams/architecture.excalidraw')
    } finally {
      await manager.dispose()
    }
    expect(mcpDisposeSpy).toHaveBeenCalledTimes(1)
  })

  it('composes outgoing prompts with distinct Excalidraw and Text system prompts', () => {
    // Plain user prompt without a system prompt remains unchanged.
    expect(composeOutgoingPrompt('  Explain Raft consensus  ')).toBe('Explain Raft consensus')
    // Blank or whitespace-only prompts produce an empty string.
    expect(composeOutgoingPrompt('   ', DEFAULT_TEXT_SYSTEM_PROMPT)).toBe('')

    // Excalidraw and Text views supply distinct default system prompts.
    expect(DEFAULT_EXCALIDRAW_SYSTEM_PROMPT).not.toBe(DEFAULT_TEXT_SYSTEM_PROMPT)

    // Excalidraw prompt wraps its system prompt ahead of the user message.
    const excalidrawPrompt = composeOutgoingPrompt('Draw a Raft leader election state diagram', DEFAULT_EXCALIDRAW_SYSTEM_PROMPT)
    expect(excalidrawPrompt).toContain('[System Prompt]')
    expect(excalidrawPrompt).toContain(DEFAULT_EXCALIDRAW_SYSTEM_PROMPT)
    expect(excalidrawPrompt).toContain('[User Input]\nDraw a Raft leader election state diagram')

    // Text prompt combines both systemPrompt and optional custom formatter cleanly.
    const textPrompt = composeOutgoingPrompt(
      'Organize study notes',
      DEFAULT_TEXT_SYSTEM_PROMPT,
      raw => `Topic: ${raw}`,
    )
    expect(textPrompt).toContain(DEFAULT_TEXT_SYSTEM_PROMPT)
    expect(textPrompt).toContain('[User Input]\nTopic: Organize study notes')
  })

  it('defaults UI labels to Chinese and maps all keys to English via client i18n', () => {
    expect(getClientLocale()).toBe('zh')
    expect(t('sidebarLabel')).toBe(UI_LABELS.zh.sidebarLabel)
    expect(t('sidebarLabel', 'en')).toBe('Learning Coach')

    setClientLocale('en')
    expect(getClientLocale()).toBe('en')
    expect(t('selectWorkspace')).toBe('Select Workspace')
    expect(Object.keys(UI_LABELS.en)).toEqual(Object.keys(UI_LABELS.zh))
  })

  it('exposes a 5-second first-load reveal duration and sidebar re-entry notification hook', () => {
    expect(FIRST_LOAD_REVEAL_MS).toBe(5000)
    const onReenter = vi.fn()
    const unsubscribe = subscribeLearningCoachReenter(onReenter)
    notifyLearningCoachReenter()
    expect(onReenter).toHaveBeenCalledTimes(1)
    unsubscribe()
    notifyLearningCoachReenter()
    expect(onReenter).toHaveBeenCalledTimes(1)
  })

  it('retrieves user-configured LLMs via utils/getModels.ts across DSH RPC, Host LLM, and HTTP API', async () => {
    // 1. DSH Client RPC path (`remote.session.modelCatalog()`).
    const remoteListeners = new Map<string, Array<() => void>>()
    const selectSpy = vi.fn(async () => ({ ok: true }))
    let sessionModel: { provider: string; model: string; reasoningEffort?: string } = {
      provider: 'openai',
      model: 'gpt-4o',
    }

    const clientCtx = {
      get(key: string) {
        if (key === 'remote.session') {
          return {
            modelCatalog: async () => ({
              ok: true as const,
              value: {
                default: {
                  provider: 'deepseek-account',
                  model: 'deepseek-reasoner',
                  reasoningEffort: 'high',
                },
                groups: [
                  {
                    id: 'deepseek-account',
                    name: 'DeepSeek',
                    models: [
                      { id: 'deepseek-chat', name: 'DeepSeek Chat' },
                      {
                        id: 'deepseek-reasoner',
                        name: 'DeepSeek Reasoner',
                        reasoning: {
                          defaultEffort: 'medium',
                          efforts: [
                            { id: 'low', name: 'Low' },
                            { id: 'high', name: 'High' },
                          ],
                        },
                      },
                    ],
                  },
                ],
              },
            }),
          }
        }
        if (key === 'remote') {
          return {
            $on(event: string, listener: () => void) {
              const list = remoteListeners.get(event) ?? []
              list.push(listener)
              remoteListeners.set(event, list)
              return () => {
                remoteListeners.set(event, (remoteListeners.get(event) ?? []).filter(fn => fn !== listener))
              }
            },
          }
        }
        if (key === 'modelDirectories') {
          return {
            directoryFor: () => ({
              store: { getSnapshot: () => ({ current: sessionModel }) },
              select: async (selection: { provider: string; model: string; reasoningEffort?: string }) => {
                sessionModel = selection
                return selectSpy()
              },
            }),
          }
        }
        return undefined
      },
    } as unknown as Context

    setClientBridgeContext(clientCtx)
    const rpcModels = await getModels({ ctx: getClientBridgeContext() })
    expect(rpcModels.source).toBe('dsh-remote')
    expect(rpcModels.defaultSelection).toEqual({
      provider: 'deepseek-account',
      model: 'deepseek-reasoner',
      reasoningEffort: 'high',
    })
    expect(rpcModels.models).toHaveLength(2)
    expect(rpcModels.models.find(m => m.model === 'deepseek-reasoner')?.isDefault).toBe(true)

    // Syncing an older session applies the inherited model once and skips redundant calls.
    expect(await syncSessionModel('session-1', rpcModels.defaultSelection!)).toBe(true)
    expect(selectSpy).toHaveBeenCalledTimes(1)
    expect(await syncSessionModel('session-1', rpcModels.defaultSelection!)).toBe(true)
    expect(selectSpy).toHaveBeenCalledTimes(1)

    // Host settings broadcasts notify subscribed ModelComposerBar components.
    const onModelUpdate = vi.fn()
    const unsubUpdate = subscribeModelConfigUpdates(onModelUpdate)
    for (const fn of remoteListeners.get('settings/document-updated') ?? []) fn()
    expect(onModelUpdate).toHaveBeenCalledTimes(1)
    unsubUpdate()

    // 2. Host `ctx.llm` + `ctx.agentDefaultModel` path and `GET /api/learning-coach/models` HTTP fallback.
    const hostCtx = new Context()
    let registeredHandler: ((req: IncomingMessage, res: ServerResponse) => void | Promise<void>) | null = null
    hostCtx.provide('webServer' as never)
    hostCtx.set('webServer' as never, {
      register(route: { handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void> }) {
        registeredHandler = route.handler
        return () => {}
      },
    } as never)
    hostCtx.provide('llm' as never)
    hostCtx.set('llm' as never, {
      listProviders: () => [{ id: 'anthropic', name: 'Anthropic' }],
      listModels: async () => [{ id: 'claude-sonnet', name: 'Claude Sonnet' }],
    } as never)
    hostCtx.provide('agentDefaultModel' as never)
    hostCtx.set('agentDefaultModel' as never, {
      currentSelection: () => ({ provider: 'anthropic', model: 'claude-sonnet' }),
    } as never)

    const hostResult = await getModels({ ctx: hostCtx })
    expect(hostResult.source).toBe('host-llm')
    expect(hostResult.defaultSelection).toEqual({ provider: 'anthropic', model: 'claude-sonnet' })
    expect(hostResult.models[0]?.modelName).toBe('Claude Sonnet')

    const config = resolveConfig({ excalidrawAutoStart: false })
    const manager = new ExcalidrawServiceManager(hostCtx, config)
    const disposeApi = registerWorkspaceApi(hostCtx, config, manager)
    const httpResult = await getModels({
      enableHttpFallback: true,
      fetchImpl: (async (url: string | URL | Request) => {
        const res = await invokeMockRoute(registeredHandler!, 'GET', String(url))
        return {
          ok: res.status >= 200 && res.status < 300,
          status: res.status,
          json: async () => res.json,
        } as Response
      }) as typeof fetch,
    })
    expect(httpResult.source).toBe('http-api')
    expect(httpResult.defaultSelection).toEqual({ provider: 'anthropic', model: 'claude-sonnet' })
    expect(httpResult.models[0]?.isDefault).toBe(true)

    disposeApi?.()
    await manager.dispose()
  })
})
