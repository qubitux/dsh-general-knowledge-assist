import type {
  ExcalidrawServiceStatus,
  WorkspaceDiagramItem,
  WorkspaceDocumentItem,
} from '../types.ts'

// Base HTTP path prefix mounted by the Learning Coach host plugin.
const API_BASE = '/api/learning-coach'

// Performs a typed JSON request against the host plugin API and raises descriptive errors on failure.
async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  // Execute fetch request with JSON headers and no-store caching.
  const response = await fetch(`${API_BASE}${path}`, {
    cache: 'no-store',
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  })
  // Parsed JSON response payload.
  const data = await response.json().catch(() => ({})) as T & { ok?: boolean; error?: string }
  if (!response.ok || (data && typeof data === 'object' && data.ok === false)) {
    throw new Error(data?.error || `Request failed (HTTP ${response.status}).`)
  }
  return data
}

// Queries the live status of the local Excalidraw canvas service and MCP registration.
export async function fetchExcalidrawStatus(): Promise<ExcalidrawServiceStatus> {
  const data = await requestJson<{ status: ExcalidrawServiceStatus }>('/excalidraw/status')
  return data.status
}

// Starts or rebinds the local Excalidraw canvas service to the specified workspace root.
export async function startExcalidrawService(workspace?: string | null): Promise<ExcalidrawServiceStatus> {
  const data = await requestJson<{ status: ExcalidrawServiceStatus }>('/excalidraw/start', {
    method: 'POST',
    body: JSON.stringify(workspace ? { workspace } : {}),
  })
  return data.status
}

// Lists `.excalidraw` scene files inside the specified workspace.
export async function listWorkspaceDiagrams(workspace: string): Promise<readonly WorkspaceDiagramItem[]> {
  const query = encodeURIComponent(workspace)
  const data = await requestJson<{ files: WorkspaceDiagramItem[] }>(`/excalidraw/files?workspace=${query}`)
  return data.files ?? []
}

// Persists the current live Excalidraw canvas into a workspace-confined `.excalidraw` file.
export async function saveExcalidrawToWorkspace(
  workspace: string,
  fileName: string,
): Promise<{ readonly relativePath: string; readonly elementCount: number }> {
  return requestJson('/excalidraw/save', {
    method: 'POST',
    body: JSON.stringify({ workspace, fileName }),
  })
}

// Loads a workspace `.excalidraw` file into the running local Excalidraw canvas.
export async function loadExcalidrawFromWorkspace(
  workspace: string,
  relativePath: string,
): Promise<{ readonly relativePath: string; readonly elementCount: number }> {
  return requestJson('/excalidraw/load', {
    method: 'POST',
    body: JSON.stringify({ workspace, path: relativePath }),
  })
}

// Syncs the live local Excalidraw canvas state with the backend server (`/api/elements/sync`).
export async function syncExcalidrawCanvas(
  workspace?: string | null,
): Promise<{ readonly count: number; readonly syncedAt: string; readonly beforeCount: number; readonly afterCount: number }> {
  return requestJson('/excalidraw/sync', {
    method: 'POST',
    body: JSON.stringify(workspace ? { workspace } : {}),
  })
}

// Clears the live local Excalidraw canvas (`/api/elements/clear`) for a fresh diagram.
export async function clearExcalidrawCanvas(
  workspace?: string | null,
): Promise<{ readonly count: number }> {
  return requestJson('/excalidraw/clear', {
    method: 'POST',
    body: JSON.stringify(workspace ? { workspace } : {}),
  })
}

// Lists Markdown documents discovered inside the specified workspace.
export async function listWorkspaceNotes(
  workspace: string,
): Promise<{ readonly files: readonly WorkspaceDocumentItem[]; readonly notesDir: string }> {
  const query = encodeURIComponent(workspace)
  const data = await requestJson<{ files: WorkspaceDocumentItem[]; notesDir: string }>(
    `/notes/list?workspace=${query}`,
  )
  return { files: data.files ?? [], notesDir: data.notesDir || 'edu-notes' }
}

// Reads a single Markdown document strictly confined inside the specified workspace.
export async function readWorkspaceNote(
  workspace: string,
  relativePath: string,
): Promise<{ readonly relativePath: string; readonly content: string }> {
  const qWs = encodeURIComponent(workspace)
  const qPath = encodeURIComponent(relativePath)
  return requestJson(`/notes/read?workspace=${qWs}&path=${qPath}`)
}

// Writes or creates a Markdown document strictly inside the specified workspace.
export async function writeWorkspaceNote(
  workspace: string,
  relativePath: string,
  content: string,
): Promise<{ readonly relativePath: string }> {
  return requestJson('/notes/write', {
    method: 'POST',
    body: JSON.stringify({ workspace, path: relativePath, content }),
  })
}
