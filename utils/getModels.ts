/**
 * Browser- and Node-safe utility for retrieving the user's configured LLMs
 * and global last-selected default model from DeepSeek Harness (DSH).
 *
 * Resolution order:
 * 1. DSH Client RPC (`remote.session.modelCatalog()`) when running inside DSH Web UI.
 * 2. DSH Host services (`ctx.llm` + `ctx.agentDefaultModel`) when called on the Node host.
 * 3. Plugin Host HTTP fallback (`GET /api/learning-coach/models`) when RPC services are unavailable.
 *
 * @module utils/getModels
 */

// Default host HTTP endpoint exposing user-configured LLMs when DSH client RPC is unavailable.
export const DEFAULT_MODELS_API_ENDPOINT = '/api/learning-coach/models' as const

// Normalized provider/model/effort tuple matching DSH's ModelSelection contract.
export interface ConfiguredModelSelection {
  // Registered LLM provider identifier (e.g., 'deepseek-account', 'openai').
  readonly provider: string
  // Provider-owned model identifier.
  readonly model: string
  // Optional adapter-owned reasoning effort identifier.
  readonly reasoningEffort?: string
}

// Single reasoning effort choice advertised by a configured model.
export interface ConfiguredModelReasoningOption {
  // Effort identifier submitted in selectModel requests.
  readonly id: string
  // Localized human-readable effort label.
  readonly name: string
}

// Single model entry inside a provider group.
export interface ConfiguredModelCatalogItem {
  // Provider-owned model identifier.
  readonly id: string
  // Human-readable model display name.
  readonly name: string
  // Optional reasoning effort metadata supported by this model.
  readonly reasoning?: {
    // Supported reasoning effort levels.
    readonly efforts: readonly ConfiguredModelReasoningOption[]
    // Default effort ID applied when none is explicitly chosen.
    readonly defaultEffort?: string
  }
}

// Provider group entry bundling all configured/routable models under one provider.
export interface ConfiguredModelProviderGroup {
  // Provider identifier.
  readonly id: string
  // Human-readable provider display name.
  readonly name: string
  // Routable models belonging to this provider.
  readonly models: readonly ConfiguredModelCatalogItem[]
}

// Flattened model entry convenient for dropdowns, search lists, and quick lookups.
export interface ConfiguredModelEntry {
  // Provider identifier.
  readonly provider: string
  // Provider display name.
  readonly providerName: string
  // Provider-owned model identifier.
  readonly model: string
  // Human-readable model display name.
  readonly modelName: string
  // Whether this model matches the user's global last-selected default selection.
  readonly isDefault: boolean
  // Optional reasoning effort metadata supported by this model.
  readonly reasoning?: ConfiguredModelCatalogItem['reasoning']
}

// Structured result returned by `getModels()`.
export interface ConfiguredModelsResult {
  // User's global last-selected default model across conversations and workspaces, or null.
  readonly defaultSelection: ConfiguredModelSelection | null
  // Provider-grouped configured/routable models.
  readonly groups: readonly ConfiguredModelProviderGroup[]
  // Flattened list of all configured models across all providers.
  readonly models: readonly ConfiguredModelEntry[]
  // Data source that supplied this catalog snapshot.
  readonly source: 'dsh-remote' | 'host-llm' | 'http-api' | 'empty'
}

// Minimal duck-typed DSH `remote.session` interface for client-side model catalog lookup.
export interface ModelCatalogRemoteSessionLike {
  // Fetches all routable provider model groups and the Host's global last-selected default model.
  modelCatalog?(): Promise<
    | { ok: true; value: { default?: unknown; groups?: unknown } }
    | { ok: false; error?: { code?: string; message?: string } }
    | { default?: unknown; groups?: unknown }
  >
}

// Optional runtime inputs accepted by `getModels()`.
export interface GetModelsOptions {
  // Active Cordis client or host context exposing `remote.session` or `llm` + `agentDefaultModel`.
  readonly ctx?: unknown
  // Optional explicit `remote.session` RPC handle taking precedence over `ctx` lookup.
  readonly remoteSession?: ModelCatalogRemoteSessionLike | null
  // Optional HTTP fallback URL when running in a browser without `remote.session` (default: `/api/learning-coach/models`).
  readonly apiEndpoint?: string
  // Optional custom fetch implementation for HTTP fallback or unit tests.
  readonly fetchImpl?: typeof fetch
  // Whether to allow HTTP fallback when neither client RPC nor host LLM service is available (default: `true` in browsers).
  readonly enableHttpFallback?: boolean
}

// Minimal duck-typed shape for DSH Host `ctx.llm` registry service.
interface HostLlmServiceLike {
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

// Minimal duck-typed shape for DSH Host `ctx.agentDefaultModel` service.
interface HostDefaultModelServiceLike {
  currentSelection?(): unknown
}

// Safely reads a named service from a Cordis context object.
function readContextService<T>(ctx: unknown, key: string): T | undefined {
  if (!ctx || typeof ctx !== 'object') return undefined
  const record = ctx as { get?: (name: string) => unknown; [prop: string]: unknown }
  try {
    if (typeof record.get === 'function') {
      const value = record.get(key)
      if (value !== undefined) return value as T
    }
  } catch {
    // Fall back to direct property lookup below.
  }
  return record[key] as T | undefined
}

// Normalizes an untrusted model selection object into a clean ConfiguredModelSelection, or null.
function normalizeSelection(raw: unknown): ConfiguredModelSelection | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const provider = typeof record.provider === 'string' ? record.provider.trim() : ''
  const model = typeof record.model === 'string' ? record.model.trim() : ''
  if (!provider || !model) return null
  const reasoningEffort = typeof record.reasoningEffort === 'string' && record.reasoningEffort.trim().length > 0
    ? record.reasoningEffort.trim()
    : undefined
  return reasoningEffort ? { provider, model, reasoningEffort } : { provider, model }
}

// Normalizes raw provider groups from RPC, host registry, or HTTP responses into validated structures.
function normalizeGroups(rawGroups: unknown): ConfiguredModelProviderGroup[] {
  if (!Array.isArray(rawGroups)) return []
  const normalized: ConfiguredModelProviderGroup[] = []
  for (const rawGroup of rawGroups) {
    if (!rawGroup || typeof rawGroup !== 'object') continue
    const groupRecord = rawGroup as Record<string, unknown>
    const groupId = typeof groupRecord.id === 'string' ? groupRecord.id.trim() : ''
    if (!groupId) continue
    const groupName = typeof groupRecord.name === 'string' && groupRecord.name.trim().length > 0
      ? groupRecord.name.trim()
      : groupId
    const rawModels = Array.isArray(groupRecord.models) ? groupRecord.models : []
    const models: ConfiguredModelCatalogItem[] = []
    for (const rawModel of rawModels) {
      if (!rawModel || typeof rawModel !== 'object') continue
      const modelRecord = rawModel as Record<string, unknown>
      const modelId = typeof modelRecord.id === 'string' ? modelRecord.id.trim() : ''
      if (!modelId) continue
      const modelName = typeof modelRecord.name === 'string' && modelRecord.name.trim().length > 0
        ? modelRecord.name.trim()
        : modelId
      // Normalize optional reasoning effort metadata when advertised by the model.
      let reasoning: ConfiguredModelCatalogItem['reasoning']
      if (modelRecord.reasoning && typeof modelRecord.reasoning === 'object') {
        const rRecord = modelRecord.reasoning as Record<string, unknown>
        const rawEfforts = Array.isArray(rRecord.efforts) ? rRecord.efforts : []
        const efforts: ConfiguredModelReasoningOption[] = []
        for (const rawEffort of rawEfforts) {
          if (!rawEffort || typeof rawEffort !== 'object') continue
          const eRecord = rawEffort as Record<string, unknown>
          const effortId = typeof eRecord.id === 'string' ? eRecord.id.trim() : ''
          if (!effortId) continue
          const effortName = typeof eRecord.name === 'string' && eRecord.name.trim().length > 0
            ? eRecord.name.trim()
            : effortId
          efforts.push({ id: effortId, name: effortName })
        }
        const defaultEffort = typeof rRecord.defaultEffort === 'string' && rRecord.defaultEffort.trim().length > 0
          ? rRecord.defaultEffort.trim()
          : undefined
        if (efforts.length > 0 || defaultEffort) {
          reasoning = defaultEffort ? { efforts, defaultEffort } : { efforts }
        }
      }
      models.push(reasoning ? { id: modelId, name: modelName, reasoning } : { id: modelId, name: modelName })
    }
    if (models.length > 0) {
      normalized.push({ id: groupId, name: groupName, models })
    }
  }
  return normalized
}

// Builds a complete ConfiguredModelsResult including flattened entries and default flags.
function buildModelsResult(
  defaultSelection: ConfiguredModelSelection | null,
  groups: readonly ConfiguredModelProviderGroup[],
  source: ConfiguredModelsResult['source'],
): ConfiguredModelsResult {
  // Flattened list of all configured models annotated with default-selection state.
  const models: ConfiguredModelEntry[] = []
  for (const group of groups) {
    for (const item of group.models) {
      const isDefault = Boolean(
        defaultSelection
        && defaultSelection.provider === group.id
        && defaultSelection.model === item.id,
      )
      models.push({
        provider: group.id,
        providerName: group.name,
        model: item.id,
        modelName: item.name,
        isDefault,
        ...(item.reasoning ? { reasoning: item.reasoning } : {}),
      })
    }
  }
  return { defaultSelection, groups, models, source }
}

// Retrieves all user-configured LLMs and the global last-selected default model from DSH.
export async function getModels(options: GetModelsOptions = {}): Promise<ConfiguredModelsResult> {
  // 1. Primary path (DSH Client UI): query live `remote.session.modelCatalog()`.
  const remoteSession = options.remoteSession
    ?? readContextService<ModelCatalogRemoteSessionLike>(options.ctx, 'remote.session')
    ?? readContextService<{ session?: ModelCatalogRemoteSessionLike }>(options.ctx, 'remote')?.session
  if (remoteSession && typeof remoteSession.modelCatalog === 'function') {
    const response = await remoteSession.modelCatalog()
    if (response && typeof response === 'object' && 'ok' in response) {
      if (!response.ok) {
        throw new Error(response.error?.message || response.error?.code || 'Failed to load user model configuration.')
      }
      const value = response.value
      return buildModelsResult(normalizeSelection(value?.default), normalizeGroups(value?.groups), 'dsh-remote')
    }
    if (response && typeof response === 'object') {
      const payload = response as { default?: unknown; groups?: unknown }
      return buildModelsResult(normalizeSelection(payload.default), normalizeGroups(payload.groups), 'dsh-remote')
    }
  }

  // 2. Host path (DSH Node plugin runtime): query `ctx.llm` + `ctx.agentDefaultModel`.
  const hostLlm = readContextService<HostLlmServiceLike>(options.ctx, 'llm')
  if (hostLlm && typeof hostLlm.listProviders === 'function' && typeof hostLlm.listModels === 'function') {
    const defaultService = readContextService<HostDefaultModelServiceLike>(options.ctx, 'agentDefaultModel')
    const defaultSelection = normalizeSelection(defaultService?.currentSelection?.())
    const providers = hostLlm.listProviders()
    const rawGroups = await Promise.all(providers.map(async (provider) => {
      try {
        const listed = await hostLlm.listModels!(provider.id)
        const models = await Promise.all(listed.map(async (item) => {
          let reasoning: ConfiguredModelCatalogItem['reasoning']
          if (typeof hostLlm.resolveModelInfo === 'function') {
            try {
              const info = await hostLlm.resolveModelInfo(provider.id, item.id)
              if (info?.reasoning) {
                reasoning = {
                  efforts: info.reasoning.efforts.map(e => ({ id: e.id, name: e.name || e.id })),
                  ...(info.reasoning.defaultEffort ? { defaultEffort: info.reasoning.defaultEffort } : {}),
                }
              }
            } catch {
              // Non-fatal: keep base model metadata when reasoning lookup is unavailable.
            }
          }
          return {
            id: item.id,
            name: item.name || item.id,
            ...(reasoning ? { reasoning } : {}),
          }
        }))
        return { id: provider.id, name: provider.name || provider.id, models }
      } catch {
        return null
      }
    }))
    const groups = normalizeGroups(rawGroups.filter(Boolean))
    return buildModelsResult(defaultSelection, groups, 'host-llm')
  }

  // 3. HTTP fallback path (browser without direct remote.session): query `/api/learning-coach/models`.
  const allowHttp = options.enableHttpFallback ?? (typeof window !== 'undefined' || Boolean(options.fetchImpl))
  const fetchFn = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (allowHttp && fetchFn) {
    const endpoint = options.apiEndpoint ?? DEFAULT_MODELS_API_ENDPOINT
    const response = await fetchFn(endpoint, { cache: 'no-store' })
    const data = await response.json().catch(() => ({})) as {
      ok?: boolean
      error?: string
      default?: unknown
      groups?: unknown
    }
    if (!response.ok || data.ok === false) {
      throw new Error(data.error || `Failed to fetch model list (HTTP ${response.status}).`)
    }
    return buildModelsResult(normalizeSelection(data.default), normalizeGroups(data.groups), 'http-api')
  }

  return buildModelsResult(null, [], 'empty')
}
