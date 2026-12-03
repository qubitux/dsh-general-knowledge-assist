import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { t } from '../i18n.ts'
import { extractAssistantMarkdownWithoutThinking } from '../services/dsh-bridge.ts'
import type {
  DshConversationSnapshot,
  DshPendingInteraction,
  DshRenderFactorySlot,
  WorkspaceDocumentItem,
} from '../types.ts'
import {
  listWorkspaceNotes,
  readWorkspaceNote,
  writeWorkspaceNote,
} from '../utils/api-client.ts'
import { DocumentIcon, PlusIcon, RefreshIcon, SaveIcon } from '../utils/icons.tsx'
import { parseMarkdownHeadings, renderMarkdownDocument } from '../utils/markdown-outline.tsx'
import { HeadingTree } from './HeadingTree.tsx'
import { ModelComposerBar } from './ModelComposerBar.tsx'

// Virtual file identifier displaying visible assistant responses (excluding thinking traces).
const SESSION_OUTPUT_DOC_ID = '__session_output__'
// Default view-specific system prompt injected for messages sent from the Text studio dialog.
export const DEFAULT_TEXT_SYSTEM_PROMPT = [
  'The user is currently reading and organizing study notes in the Text View.',
  'Structure explanations with clear hierarchical Markdown headings (H1/H2/H3) to support the right-hand heading outline tree, and save study notes into the active workspace when requested.',
].join('\n')

// Props accepted by the TextStudioView component under the session view switcher.
export interface TextStudioViewProps {
  // Active DSH session ID for sending prompts and reading visible assistant output.
  readonly sessionId: string | undefined
  // Active workspace root directory where all Markdown files are read and written.
  readonly workspacePath: string | null
  // Whether the model is currently running in the bound session.
  readonly sessionRunning: boolean
  // Latest session-level error text, if any.
  readonly sessionError?: string | null
  // Live assembled conversation snapshot (thinking blocks are filtered out before rendering).
  readonly conversation: DshConversationSnapshot | undefined
  // Active pending manual approval or question prompt rendered above the composer.
  readonly pendingInteraction: DshPendingInteraction | undefined
  // DSH factory renderer forwarded to the approval dock.
  readonly renderFactorySlot?: DshRenderFactorySlot
  // Optional epoch-ms deadline keeping the Dynamic Island composer revealed on first view load.
  readonly initialRevealUntil?: number | null
  // Optional override for the Text composer system prompt.
  readonly systemPrompt?: string
  // Callback prompting the user to pick a workspace when none is active.
  readonly onRequestSelectWorkspace?: () => void
}

// Structured Markdown text workspace with a right-hand heading tree and dedicated bottom LLM dialog bar.
export function TextStudioView({
  sessionId,
  workspacePath,
  sessionRunning,
  sessionError,
  conversation,
  pendingInteraction,
  renderFactorySlot,
  initialRevealUntil,
  systemPrompt,
  onRequestSelectWorkspace,
}: TextStudioViewProps): ReactNode {
  // Discovered Markdown files inside the active workspace.
  const [files, setFiles] = useState<readonly WorkspaceDocumentItem[]>([])
  // Configured workspace-relative notes directory returned by the host API.
  const [notesDir, setNotesDir] = useState('edu-notes')
  // Currently selected document path or the virtual session transcript ID.
  const [selectedDocId, setSelectedDocId] = useState<string>(SESSION_OUTPUT_DOC_ID)
  // Raw Markdown text of the currently loaded workspace file.
  const [fileContent, setFileContent] = useState('')
  // Whether the user has unsaved local edits in editor mode.
  const [dirty, setDirty] = useState(false)
  // Toggle between formatted preview mode and raw Markdown edit mode.
  const [editMode, setEditMode] = useState(false)
  // Whether the inline "new note" filename bar is visible.
  const [creatingNote, setCreatingNote] = useState(false)
  // Filename input when creating a new Markdown note inside the workspace.
  const [newNoteName, setNewNoteName] = useState('')
  // Loading / saving state indicator.
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  // Inline status or error banner for note operations.
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  // Currently active heading anchor ID tracked by scroll spy.
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null)
  // Scroll container ref for heading jump and scroll-spy calculations.
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  // Tracks previous running state to auto-refresh workspace notes once a model turn completes.
  const prevRunningRef = useRef(sessionRunning)

  // Visible assistant Markdown extracted from the current session with reasoning/thinking removed.
  const sessionMarkdown = useMemo(
    () => extractAssistantMarkdownWithoutThinking(conversation),
    [conversation],
  )

  // Loads the workspace Markdown file list from the host API.
  const refreshNotesList = useCallback(async (keepSelection = true): Promise<void> => {
    if (!workspacePath) {
      setFiles([])
      return
    }
    try {
      const result = await listWorkspaceNotes(workspacePath)
      setFiles(result.files)
      setNotesDir(result.notesDir)
      if (!keepSelection && result.files.length > 0) {
        setSelectedDocId(result.files[0]!.relativePath)
      }
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    }
  }, [workspacePath])

  // Loads the selected workspace Markdown file whenever `workspacePath` or `selectedDocId` changes.
  useEffect(() => {
    void refreshNotesList(true)
  }, [refreshNotesList])

  useEffect(() => {
    if (!workspacePath || selectedDocId === SESSION_OUTPUT_DOC_ID) {
      return
    }
    let cancelled = false
    setBusyMessage('Loading workspace document...')
    setNotice(null)
    readWorkspaceNote(workspacePath, selectedDocId)
      .then((res) => {
        if (cancelled) return
        setFileContent(res.content)
        setDirty(false)
      })
      .catch((error) => {
        if (cancelled) return
        setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
      })
      .finally(() => {
        if (!cancelled) setBusyMessage(null)
      })
    return () => {
      cancelled = true
    }
  }, [workspacePath, selectedDocId])

  // Refresh workspace notes automatically after the LLM finishes a turn (it may have written edu-notes files).
  useEffect(() => {
    if (prevRunningRef.current && !sessionRunning && workspacePath) {
      void refreshNotesList(true)
      if (selectedDocId !== SESSION_OUTPUT_DOC_ID && !dirty) {
        void readWorkspaceNote(workspacePath, selectedDocId)
          .then(res => setFileContent(res.content))
          .catch(() => {})
      }
    }
    prevRunningRef.current = sessionRunning
  }, [sessionRunning, workspacePath, selectedDocId, dirty, refreshNotesList])

  // Effective Markdown body currently displayed and indexed into the right-hand HeadingTree.
  const activeMarkdown = selectedDocId === SESSION_OUTPUT_DOC_ID
    ? (sessionMarkdown || '# Learning Text Workspace\n\n## Getting Started\n\nAsk the LLM in the composer below, or click New Note above to create a Markdown note in the current workspace.\n\n### Features\n\n- Model thinking traces are hidden by default to keep reading focused\n- The right-hand heading tree updates live and scrolls smoothly on click\n- All created and saved notes remain strictly inside the selected workspace')
    : fileContent

  // Parse active Markdown into a flat anchor list and nested heading tree.
  const { flat: flatHeadings, tree: headingTree } = useMemo(
    () => parseMarkdownHeadings(activeMarkdown),
    [activeMarkdown],
  )

  // Rendered semantic React document aligned to heading anchor IDs.
  const renderedDocument = useMemo(
    () => renderMarkdownDocument(activeMarkdown, flatHeadings),
    [activeMarkdown, flatHeadings],
  )

  // Keep activeHeadingId valid when the document's headings change.
  useEffect(() => {
    if (flatHeadings.length === 0) {
      setActiveHeadingId(null)
    } else if (!activeHeadingId || !flatHeadings.some(h => h.id === activeHeadingId)) {
      setActiveHeadingId(flatHeadings[0]!.id)
    }
  }, [flatHeadings, activeHeadingId])

  // Updates active heading highlight as the user scrolls through the document preview.
  const handleDocumentScroll = (): void => {
    const container = scrollContainerRef.current
    if (!container || flatHeadings.length === 0) return
    const containerTop = container.getBoundingClientRect().top
    let currentId = flatHeadings[0]!.id
    for (const item of flatHeadings) {
      const el = container.querySelector<HTMLElement>(`[data-heading-id="${CSS.escape(item.id)}"]`)
      if (!el) continue
      if (el.getBoundingClientRect().top - containerTop <= 36) {
        currentId = item.id
      } else {
        break
      }
    }
    setActiveHeadingId(currentId)
  }

  // Smoothly scrolls to a heading selected in the right-hand outline tree.
  const handleSelectHeading = (headingId: string): void => {
    setActiveHeadingId(headingId)
    if (editMode) {
      setEditMode(false)
      requestAnimationFrame(() => {
        const el = scrollContainerRef.current?.querySelector<HTMLElement>(
          `[data-heading-id="${CSS.escape(headingId)}"]`,
        )
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
      return
    }
    const el = scrollContainerRef.current?.querySelector<HTMLElement>(
      `[data-heading-id="${CSS.escape(headingId)}"]`,
    )
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // Creates a new Markdown note strictly inside `<workspace>/<notesDir>/`.
  const handleCreateWorkspaceNote = async (): Promise<void> => {
    if (!workspacePath) {
      onRequestSelectWorkspace?.()
      return
    }
    const cleanName = newNoteName.trim().replace(/^\/+/, '')
    if (!cleanName) {
      setNotice({ kind: 'error', text: 'Please enter a note filename (e.g., study-note.md).' })
      return
    }
    // Target path confined under the workspace's notesDir when no subfolder is specified.
    const targetPath = cleanName.includes('/') ? cleanName : `${notesDir}/${cleanName}`
    // Initial Markdown content seeded into the new workspace document.
    const titleLabel = cleanName.replace(/\.md$/i, '').split('/').pop() || 'Study Note'
    const initialBody = selectedDocId === SESSION_OUTPUT_DOC_ID && sessionMarkdown.trim().length > 0
      ? sessionMarkdown
      : `# ${titleLabel}\n\n## Core Concepts\n\n## Key Takeaways\n`

    setBusyMessage('Creating workspace note...')
    setNotice(null)
    try {
      const saved = await writeWorkspaceNote(workspacePath, targetPath, initialBody)
      await refreshNotesList(true)
      setSelectedDocId(saved.relativePath)
      setFileContent(initialBody)
      setDirty(false)
      setCreatingNote(false)
      setNewNoteName('')
      setNotice({ kind: 'info', text: `Saved to workspace: ${saved.relativePath}` })
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusyMessage(null)
    }
  }

  // Persists the currently open file (or prompts for a filename when on the virtual transcript) into the workspace.
  const handleSaveCurrentNote = async (): Promise<void> => {
    if (!workspacePath) {
      onRequestSelectWorkspace?.()
      return
    }
    if (selectedDocId === SESSION_OUTPUT_DOC_ID) {
      setCreatingNote(true)
      setNewNoteName(`note-${new Date().toISOString().slice(0, 10)}.md`)
      return
    }
    setBusyMessage('Saving...')
    setNotice(null)
    try {
      const saved = await writeWorkspaceNote(workspacePath, selectedDocId, fileContent)
      setDirty(false)
      setNotice({ kind: 'info', text: `Saved: ${saved.relativePath}` })
      await refreshNotesList(true)
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusyMessage(null)
    }
  }

  return (
    <section className="lc-pane-shell" aria-label={t('textViewAria')}>
      <div className="lc-pane-toolbar">
        <div className="lc-pane-toolbar-left">
          <span className="lc-pane-title">
            <DocumentIcon size={14} />
            <span>{t('viewText')}</span>
          </span>

          <select
            className="lc-select"
            aria-label={t('selectNoteAria')}
            value={selectedDocId}
            onChange={(e) => {
              setSelectedDocId(e.target.value)
              setEditMode(false)
              setNotice(null)
            }}
          >
            <option value={SESSION_OUTPUT_DOC_ID}>{t('currentChatOutputOption')}</option>
            {files.map(file => (
              <option key={file.relativePath} value={file.relativePath}>
                {file.relativePath}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="lc-small-btn"
            title={t('refreshNotesTitle')}
            onClick={() => void refreshNotesList(true)}
          >
            <RefreshIcon size={13} />
          </button>
        </div>

        <div className="lc-pane-toolbar-right">
          {selectedDocId !== SESSION_OUTPUT_DOC_ID && (
            <button
              type="button"
              className="lc-small-btn"
              onClick={() => setEditMode(prev => !prev)}
            >
              {editMode ? t('preview') : t('edit')}
            </button>
          )}
          <button
            type="button"
            className="lc-small-btn"
            onClick={() => {
              setCreatingNote(prev => !prev)
              setNotice(null)
            }}
          >
            <PlusIcon size={13} />
            <span>{t('newNote')}</span>
          </button>
          <button
            type="button"
            className="lc-small-btn is-primary"
            disabled={Boolean(busyMessage)}
            onClick={() => void handleSaveCurrentNote()}
          >
            <SaveIcon size={13} />
            <span>{dirty ? t('saveChanges') : t('saveToWorkspace')}</span>
          </button>
        </div>
      </div>

      {creatingNote && (
        <div className="lc-doc-meta-strip">
          <input
            type="text"
            className="lc-text-input"
            value={newNoteName}
            placeholder={`Filename (created under ${notesDir}/, e.g., rust-basics.md)`}
            onChange={e => setNewNoteName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                void handleCreateWorkspaceNote()
              }
            }}
          />
          <button
            type="button"
            className="lc-small-btn is-primary"
            disabled={Boolean(busyMessage)}
            onClick={() => void handleCreateWorkspaceNote()}
          >
            {t('createAndSave')}
          </button>
          <button type="button" className="lc-small-btn" onClick={() => setCreatingNote(false)}>
            {t('cancel')}
          </button>
        </div>
      )}

      {(notice || busyMessage || workspacePath) && (
        <div className="lc-doc-meta-strip">
          <span className="lc-doc-path-code">
            {workspacePath
              ? (selectedDocId === SESSION_OUTPUT_DOC_ID
                ? `${t('workspacePrefix')}${workspacePath}`
                : `${workspacePath}/${selectedDocId}`)
              : t('noWorkspaceBound')}
          </span>
          {busyMessage && <span>{busyMessage}</span>}
          {!busyMessage && notice && (
            <span style={{ color: notice.kind === 'error' ? 'var(--lc-danger)' : 'var(--lc-accent)' }}>
              {notice.text}
            </span>
          )}
        </div>
      )}

      <div className="lc-text-stage">
        {editMode && selectedDocId !== SESSION_OUTPUT_DOC_ID ? (
          <textarea
            className="lc-doc-editor"
            value={fileContent}
            aria-label={t('editMarkdownAria')}
            onChange={(e) => {
              setFileContent(e.target.value)
              setDirty(true)
            }}
          />
        ) : (
          <div ref={scrollContainerRef} className="lc-doc-scroll" onScroll={handleDocumentScroll}>
            <article className="lc-doc-article">{renderedDocument}</article>
          </div>
        )}

        <HeadingTree
          tree={headingTree}
          totalCount={flatHeadings.length}
          activeHeadingId={activeHeadingId}
          onSelectHeading={handleSelectHeading}
        />
      </div>

      <ModelComposerBar
        sessionId={sessionId}
        sessionRunning={sessionRunning}
        sessionError={sessionError}
        pendingInteraction={pendingInteraction}
        renderFactorySlot={renderFactorySlot}
        placeholder="Ask about the current text, or ask the LLM to generate/update structured study notes in the workspace..."
        systemPrompt={systemPrompt ?? DEFAULT_TEXT_SYSTEM_PROMPT}
        initialRevealUntil={initialRevealUntil}
        onRequestSelectWorkspace={onRequestSelectWorkspace}
      />
    </section>
  )
}
