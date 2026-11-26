/**
 * Workspace filesystem persistence for cross-session course artifacts:
 * `diagnosis.json`, `syllabus.md`, `notes.md`, and `quizzes.md`.
 * Registers writable roots via `ctx.sandboxPolicy.registerWritableRoot` prior to writes
 * and forwards `AbortSignal` to all file I/O operations.
 * @module storage
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'
import type { ResolvedLearningCoachConfig } from './config.ts'
import { EduDomainError, NoteAlreadyExistsError } from './errors.ts'
import { resolveCourseFilePath, resolveNotesRootDir } from './path-guard.ts'
import type {
  DiagnosisProfile,
  GradedQuestionRecord,
  LearningSource,
  ParsedSyllabusModule,
  QuizAttemptSummary,
  SyllabusModule,
  TeachContent,
} from './types.ts'

/** Canonical filename for learner diagnosis profile. */
export const DIAGNOSIS_FILE = 'diagnosis.json' as const

/** Canonical filename for the module checklist syllabus. */
export const SYLLABUS_FILE = 'syllabus.md' as const

/** Canonical filename for lesson teaching content and structured class notes. */
export const NOTES_FILE = 'notes.md' as const

/** Canonical filename for graded quiz attempt history. */
export const QUIZZES_FILE = 'quizzes.md' as const

/** Tracks sessions that have already received a runtime writable-root registration for a directory. */
const grantedRootCache = new WeakMap<Session, Set<string>>()

/**
 * Resolve the absolute workspace root directory for a tool execution.
 * Prefers `session.header.cwd`, then `ctx.sandboxPolicy.resolve()`, then `process.cwd()`.
 * @param ctx - Cordis plugin context.
 * @param session - Optional active session of the calling agent.
 * @returns Absolute workspace root path.
 */
export function resolveWorkspaceRoot(ctx: Context, session?: Session): string {
  if (session?.header.cwd) {
    return session.header.cwd
  }
  /** Optional sandbox policy service looked up safely via Cordis `ctx.get`. */
  const sandboxPolicy = ctx.get('sandboxPolicy')
  if (sandboxPolicy) {
    return sandboxPolicy.resolve({ session }).workspaceRoot
  }
  return process.cwd()
}

/**
 * Ensure the configured `notesDir` exists on disk and is explicitly registered as a
 * writable root with `ctx.sandboxPolicy.registerWritableRoot(session, directory)`.
 * Grants are runtime-only in DSH and are re-applied lazily after resume/fork.
 * @param ctx - Cordis plugin context.
 * @param session - Active live session receiving the writable-root grant.
 * @param config - Resolved plugin configuration.
 * @param signal - Cooperative cancellation signal forwarded from `exec.signal`.
 * @returns Absolute workspace root and absolute confined notes root directory.
 */
export async function ensureWritableNotesRoot(
  ctx: Context,
  session: Session | undefined,
  config: ResolvedLearningCoachConfig,
  signal?: AbortSignal,
): Promise<{ readonly workspaceRoot: string; readonly notesRootDir: string }> {
  signal?.throwIfAborted()
  /** Active workspace root path. */
  const workspaceRoot = resolveWorkspaceRoot(ctx, session)
  /** Confined absolute notes root directory. */
  const notesRootDir = resolveNotesRootDir(workspaceRoot, config.notesDir)

  await mkdir(notesRootDir, { recursive: true })
  signal?.throwIfAborted()

  /** Optional sandbox policy service looked up safely via Cordis `ctx.get`. */
  const sandboxPolicy = ctx.get('sandboxPolicy')
  if (session && sandboxPolicy) {
    /** Set of directories already registered for this live session instance. */
    let grantedDirs = grantedRootCache.get(session)
    if (!grantedDirs) {
      grantedDirs = new Set<string>()
      grantedRootCache.set(session, grantedDirs)
    }
    if (!grantedDirs.has(notesRootDir)) {
      sandboxPolicy.registerWritableRoot(session, notesRootDir)
      grantedDirs.add(notesRootDir)
    }
  }

  return { workspaceRoot, notesRootDir }
}

/**
 * Read a UTF-8 file cooperatively respecting `signal`, returning `null` when missing (`ENOENT`).
 * @param filePath - Absolute file path to read.
 * @param signal - Abort signal forwarded to `fs.promises.readFile`.
 * @returns File contents string, or `null` if the file does not exist.
 */
async function readTextIfExists(filePath: string, signal?: AbortSignal): Promise<string | null> {
  try {
    return await readFile(filePath, { encoding: 'utf8', signal })
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return null
    }
    throw err
  }
}

/**
 * Write UTF-8 text into a confined course file after ensuring directory existence and writable root.
 * @param ctx - Cordis plugin context.
 * @param session - Calling session.
 * @param config - Resolved plugin configuration.
 * @param courseId - Validated course slug.
 * @param fileName - Target artifact filename inside the course folder.
 * @param content - UTF-8 text payload to persist.
 * @param signal - Cooperative cancellation signal forwarded to `writeFile`.
 * @returns Workspace-relative POSIX path of the written file.
 */
async function writeCourseFile(
  ctx: Context,
  session: Session | undefined,
  config: ResolvedLearningCoachConfig,
  courseId: string,
  fileName: string,
  content: string,
  signal?: AbortSignal,
): Promise<string> {
  const { workspaceRoot } = await ensureWritableNotesRoot(ctx, session, config, signal)
  /** Confined paths for the target course artifact. */
  const paths = resolveCourseFilePath(workspaceRoot, config.notesDir, courseId, fileName)
  await mkdir(paths.courseDir, { recursive: true })
  await writeFile(paths.absolutePath, content, { encoding: 'utf8', signal })
  return paths.workspaceRelativePath
}

/**
 * Persist a learner diagnosis profile to `<notesDir>/<courseId>/diagnosis.json`.
 * @param ctx - Cordis plugin context.
 * @param session - Calling session.
 * @param config - Resolved plugin configuration.
 * @param profile - Structured learner profile to save.
 * @param signal - Cancellation signal forwarded to file writes.
 * @returns Workspace-relative path to `diagnosis.json`.
 */
export async function saveDiagnosisProfile(
  ctx: Context,
  session: Session | undefined,
  config: ResolvedLearningCoachConfig,
  profile: DiagnosisProfile,
  signal?: AbortSignal,
): Promise<string> {
  /** Pretty-printed lossless JSON representation. */
  const serialized = `${JSON.stringify(profile, null, 2)}\n`
  return writeCourseFile(ctx, session, config, profile.courseId, DIAGNOSIS_FILE, serialized, signal)
}

/**
 * Format syllabus modules into a structured Markdown checklist (`- [ ]` / `- [x]`)
 * with embedded lossless metadata comments for reliable round-trip parsing.
 * @param courseId - Course slug shown in the document heading.
 * @param modules - Ordered syllabus modules with completion status.
 * @returns Rendered Markdown content for `syllabus.md`.
 */
export function renderSyllabusMarkdown(
  courseId: string,
  modules: readonly ParsedSyllabusModule[],
): string {
  /** Accumulated Markdown lines. */
  const lines: string[] = [
    `# 学习路线大纲：${courseId}`,
    '',
    '> 状态说明：仅当某模块测验通过率达到阈值后，该模块才会被自动标记为 `[x]`。',
    '',
  ]

  for (const mod of modules) {
    /** Markdown task checkbox token. */
    const checkbox = mod.completed ? '[x]' : '[ ]'
    /** Human-readable prerequisite summary. */
    const prereqText = mod.prerequisites.length > 0 ? mod.prerequisites.join(', ') : '无'
    /** Serialized metadata payload enabling exact round-trip parsing across sessions. */
    const metaJson = JSON.stringify({
      id: mod.id,
      title: mod.title,
      goal: mod.goal,
      estimatedMinutes: mod.estimatedMinutes,
      prerequisites: mod.prerequisites,
      selfTestCriteria: mod.selfTestCriteria,
    })

    lines.push(`- ${checkbox} \`${mod.id}\` **${mod.title}** (${mod.estimatedMinutes} 分钟)`)
    lines.push(`  - 目标：${mod.goal}`)
    lines.push(`  - 前置依赖：${prereqText}`)
    lines.push(`  - 自测标准：${mod.selfTestCriteria}`)
    lines.push(`  <!-- edu:module:${metaJson} -->`)
    lines.push('')
  }

  return lines.join('\n')
}

/**
 * Parse `syllabus.md` back into structured module records with their `[ ]` / `[x]` state.
 * @param markdown - Raw UTF-8 text of `syllabus.md`.
 * @returns Parsed modules in file order.
 */
export function parseSyllabusMarkdown(markdown: string): ParsedSyllabusModule[] {
  /** Parsed module list. */
  const modules: ParsedSyllabusModule[] = []
  /** Line-by-line buffer for scanning checklist items and metadata comments. */
  const lines = markdown.split(/\r?\n/)

  /** Tracks the checkbox state of the most recently matched checklist line. */
  let pendingCheckbox: { id: string; title: string; completed: boolean; estimatedMinutes: number } | null = null

  for (const line of lines) {
    /** Match `- [x] \`mod-id\` **Title** (30 分钟)` checklist header lines. */
    const itemMatch = line.match(/^- \[([ xX])\] `([^`]+)` \*\*(.+?)\*\*(?: \((\d+)\s*分钟\))?/)
    if (itemMatch) {
      if (pendingCheckbox) {
        // Fallback push if an earlier hand-edited checklist item had no metadata comment.
        modules.push({
          id: pendingCheckbox.id,
          title: pendingCheckbox.title,
          goal: '',
          estimatedMinutes: pendingCheckbox.estimatedMinutes,
          prerequisites: [],
          selfTestCriteria: '',
          completed: pendingCheckbox.completed,
        })
      }
      pendingCheckbox = {
        completed: itemMatch[1].toLowerCase() === 'x',
        id: itemMatch[2].trim(),
        title: itemMatch[3].trim(),
        estimatedMinutes: itemMatch[4] ? Number.parseInt(itemMatch[4], 10) : 0,
      }
      continue
    }

    /** Match embedded metadata comment emitted by `renderSyllabusMarkdown`. */
    const metaMatch = line.match(/<!--\s*edu:module:(.+?)\s*-->/)
    if (metaMatch && pendingCheckbox) {
      try {
        /** Parsed module metadata object. */
        const parsed = JSON.parse(metaMatch[1]) as Partial<SyllabusModule>
        modules.push({
          id: typeof parsed.id === 'string' ? parsed.id : pendingCheckbox.id,
          title: typeof parsed.title === 'string' ? parsed.title : pendingCheckbox.title,
          goal: typeof parsed.goal === 'string' ? parsed.goal : '',
          estimatedMinutes: typeof parsed.estimatedMinutes === 'number'
            ? parsed.estimatedMinutes
            : pendingCheckbox.estimatedMinutes,
          prerequisites: Array.isArray(parsed.prerequisites)
            ? parsed.prerequisites.filter((x): x is string => typeof x === 'string')
            : [],
          selfTestCriteria: typeof parsed.selfTestCriteria === 'string' ? parsed.selfTestCriteria : '',
          completed: pendingCheckbox.completed,
        })
      } catch {
        modules.push({
          id: pendingCheckbox.id,
          title: pendingCheckbox.title,
          goal: '',
          estimatedMinutes: pendingCheckbox.estimatedMinutes,
          prerequisites: [],
          selfTestCriteria: '',
          completed: pendingCheckbox.completed,
        })
      }
      pendingCheckbox = null
    }
  }

  if (pendingCheckbox) {
    modules.push({
      id: pendingCheckbox.id,
      title: pendingCheckbox.title,
      goal: '',
      estimatedMinutes: pendingCheckbox.estimatedMinutes,
      prerequisites: [],
      selfTestCriteria: '',
      completed: pendingCheckbox.completed,
    })
  }

  return modules
}

/**
 * Load parsed syllabus modules for a course, or `null` when `syllabus.md` does not exist yet.
 * @param ctx - Cordis plugin context.
 * @param session - Calling session.
 * @param config - Resolved plugin configuration.
 * @param courseId - Validated course slug.
 * @param signal - Abort signal forwarded to `readFile`.
 * @returns Parsed syllabus modules or `null`.
 */
export async function loadSyllabus(
  ctx: Context,
  session: Session | undefined,
  config: ResolvedLearningCoachConfig,
  courseId: string,
  signal?: AbortSignal,
): Promise<ParsedSyllabusModule[] | null> {
  /** Workspace root resolved from session or policy. */
  const workspaceRoot = resolveWorkspaceRoot(ctx, session)
  /** Confined file path for `syllabus.md`. */
  const paths = resolveCourseFilePath(workspaceRoot, config.notesDir, courseId, SYLLABUS_FILE)
  /** Raw Markdown contents of `syllabus.md`. */
  const raw = await readTextIfExists(paths.absolutePath, signal)
  if (raw === null) {
    return null
  }
  return parseSyllabusMarkdown(raw)
}

/**
 * Save a validated syllabus to `<notesDir>/<courseId>/syllabus.md`.
 * When `replace` is `false`, existing `[x]` completions for matching module IDs are preserved
 * and existing non-overridden modules are merged if absent unless `replace` is `true`.
 * @param ctx - Cordis plugin context.
 * @param session - Calling session.
 * @param config - Resolved plugin configuration.
 * @param courseId - Validated course slug.
 * @param modules - Topologically sorted DAG-validated syllabus modules.
 * @param replace - When `true`, overwrites the entire syllabus; when `false`, preserves prior `[x]` status.
 * @param signal - Cancellation signal forwarded to I/O.
 * @returns Workspace-relative path to `syllabus.md` and total saved module count.
 */
export async function saveSyllabus(
  ctx: Context,
  session: Session | undefined,
  config: ResolvedLearningCoachConfig,
  courseId: string,
  modules: readonly SyllabusModule[],
  replace: boolean,
  signal?: AbortSignal,
): Promise<{ readonly syllabusPath: string; readonly moduleCount: number }> {
  /** Existing syllabus modules if `syllabus.md` is already present. */
  const existing = replace ? null : await loadSyllabus(ctx, session, config, courseId, signal)
  /** Set of module IDs already completed in the prior syllabus. */
  const completedIds = new Set<string>(
    (existing ?? []).filter(item => item.completed).map(item => item.id),
  )

  /** Final syllabus modules with preserved completion flags. */
  const finalModules: ParsedSyllabusModule[] = modules.map(mod => ({
    ...mod,
    completed: completedIds.has(mod.id),
  }))

  /** Rendered Markdown document. */
  const markdown = renderSyllabusMarkdown(courseId, finalModules)
  /** Workspace-relative path of the persisted syllabus file. */
  const syllabusPath = await writeCourseFile(ctx, session, config, courseId, SYLLABUS_FILE, markdown, signal)
  return { syllabusPath, moduleCount: finalModules.length }
}

/**
 * Synchronize `[x]` / `[ ]` checkboxes in `syllabus.md` so ONLY modules whose quiz attempts
 * reached `passRatio` are marked completed.
 * @param ctx - Cordis plugin context.
 * @param session - Calling session.
 * @param config - Resolved plugin configuration.
 * @param courseId - Validated course slug.
 * @param passedModuleIds - Set of module IDs with at least one passing quiz attempt.
 * @param signal - Cancellation signal forwarded to I/O.
 * @returns Updated syllabus modules.
 * @throws {EduDomainError} When `syllabus.md` does not exist yet for the course.
 */
export async function syncSyllabusCompletions(
  ctx: Context,
  session: Session | undefined,
  config: ResolvedLearningCoachConfig,
  courseId: string,
  passedModuleIds: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<ParsedSyllabusModule[]> {
  /** Existing syllabus modules on disk. */
  const existing = await loadSyllabus(ctx, session, config, courseId, signal)
  if (!existing) {
    throw new EduDomainError(
      `课程 "${courseId}" 尚未生成学习大纲（syllabus.md）。请先调用 edu_plan 生成路线图。`,
      'EDU_COURSE_NOT_FOUND',
    )
  }

  /** Whether any checkbox actually changed and requires disk write. */
  let changed = false
  /** Reconciled syllabus modules. */
  const updated = existing.map(mod => {
    /** Authoritative completion status derived exclusively from passing quizzes. */
    const shouldBeCompleted = passedModuleIds.has(mod.id)
    if (shouldBeCompleted !== mod.completed) {
      changed = true
    }
    return { ...mod, completed: shouldBeCompleted }
  })

  if (changed) {
    /** Updated syllabus Markdown. */
    const markdown = renderSyllabusMarkdown(courseId, updated)
    await writeCourseFile(ctx, session, config, courseId, SYLLABUS_FILE, markdown, signal)
  }

  return updated
}

/**
 * Render a list of authoritative learning sources into Markdown bullet links.
 * @param sources - List of `{ title, url }` references.
 * @returns Formatted Markdown bullet lines.
 */
function formatSourcesList(sources: readonly LearningSource[]): string[] {
  if (sources.length === 0) {
    return ['- （暂无外部参考来源）']
  }
  return sources.map(src => `- [${src.title}](${src.url})`)
}

/**
 * Format structured `edu_teach` lesson content for one module inside `notes.md`.
 * Uses dedicated `edu:teach` markers so lesson drafts do not collide with `edu_notes` guards.
 * @param moduleId - Target module identifier.
 * @param content - Structured lesson sections, takeaways, misconceptions, and sources.
 * @returns Delimited Markdown block for `notes.md`.
 */
function renderTeachBlock(moduleId: string, content: TeachContent): string {
  /** Start marker delimiting this module's teaching block. */
  const startMarker = `<!-- edu:teach:start:${moduleId} -->`
  /** End marker delimiting this module's teaching block. */
  const endMarker = `<!-- edu:teach:end:${moduleId} -->`

  /** Accumulated Markdown lines. */
  const lines: string[] = [
    startMarker,
    `## 模块讲解：${moduleId}`,
    '',
  ]

  for (const section of content.sections) {
    if (section.type === 'mermaid') {
      lines.push('### 图解（Mermaid）')
      lines.push('')
      lines.push(section.body.trim().startsWith('```') ? section.body.trim() : `\`\`\`mermaid\n${section.body.trim()}\n\`\`\``)
      lines.push('')
    } else if (section.type === 'code') {
      lines.push('### 代码示例')
      lines.push('')
      lines.push(section.body.trim().startsWith('```') ? section.body.trim() : `\`\`\`\n${section.body.trim()}\n\`\`\``)
      lines.push('')
    } else if (section.type === 'analogy') {
      lines.push('### 直觉与类比')
      lines.push('')
      lines.push(`> ${section.body.trim().replace(/\n/g, '\n> ')}`)
      lines.push('')
    } else {
      lines.push(section.body.trim())
      lines.push('')
    }
  }

  lines.push('### 核心要点')
  lines.push(...(content.keyTakeaways.length > 0 ? content.keyTakeaways.map(item => `- ${item}`) : ['- （无）']))
  lines.push('')

  lines.push('### 常见误解')
  lines.push(...(content.misconceptions.length > 0 ? content.misconceptions.map(item => `- ${item}`) : ['- （无）']))
  lines.push('')

  lines.push('### 权威参考来源')
  lines.push(...formatSourcesList(content.sources))
  lines.push('')
  lines.push(endMarker)

  return lines.join('\n')
}

/**
 * Upsert a delimited block inside a Markdown document.
 * @param existing - Current document text (or empty string if file is new).
 * @param header - Default file title inserted when creating a new file.
 * @param startMarker - Exact opening HTML comment delimiter.
 * @param endMarker - Exact closing HTML comment delimiter.
 * @param block - Complete replacement block including both delimiters.
 * @returns Updated document text and whether an existing block was found.
 */
function upsertDelimitedBlock(
  existing: string | null,
  header: string,
  startMarker: string,
  endMarker: string,
  block: string,
): { readonly text: string; readonly existed: boolean } {
  if (existing === null || existing.trim().length === 0) {
    return {
      text: `${header}\n\n${block}\n`,
      existed: false,
    }
  }

  /** Character offset of the existing opening marker. */
  const startIdx = existing.indexOf(startMarker)
  /** Character offset of the matching closing marker. */
  const endIdx = startIdx >= 0 ? existing.indexOf(endMarker, startIdx) : -1

  if (startIdx >= 0 && endIdx >= 0) {
    /** Prefix preceding the existing block. */
    const before = existing.slice(0, startIdx)
    /** Suffix following the existing block's closing marker. */
    const after = existing.slice(endIdx + endMarker.length)
    return {
      text: `${before}${block}${after}`,
      existed: true,
    }
  }

  /** Existing text trimmed of trailing whitespace before appending. */
  const trimmed = existing.trimEnd()
  return {
    text: `${trimmed}\n\n---\n\n${block}\n`,
    existed: false,
  }
}

/**
 * Write or update structured lesson content for a module inside `<notesDir>/<courseId>/notes.md`.
 * @param ctx - Cordis plugin context.
 * @param session - Calling session.
 * @param config - Resolved plugin configuration.
 * @param courseId - Validated course slug.
 * @param moduleId - Validated module identifier.
 * @param content - Structured teaching payload from `edu_teach`.
 * @param signal - Cooperative cancellation signal forwarded to I/O.
 * @returns Workspace-relative POSIX path to `notes.md`.
 */
export async function saveTeachContent(
  ctx: Context,
  session: Session | undefined,
  config: ResolvedLearningCoachConfig,
  courseId: string,
  moduleId: string,
  content: TeachContent,
  signal?: AbortSignal,
): Promise<string> {
  /** Workspace root for reading existing notes. */
  const workspaceRoot = resolveWorkspaceRoot(ctx, session)
  /** Confined paths for `notes.md`. */
  const paths = resolveCourseFilePath(workspaceRoot, config.notesDir, courseId, NOTES_FILE)
  /** Current contents of `notes.md`, or `null` if creating for the first time. */
  const existing = await readTextIfExists(paths.absolutePath, signal)

  /** Rendered teaching block. */
  const block = renderTeachBlock(moduleId, content)
  /** Opening delimiter for `edu_teach` module block. */
  const startMarker = `<!-- edu:teach:start:${moduleId} -->`
  /** Closing delimiter for `edu_teach` module block. */
  const endMarker = `<!-- edu:teach:end:${moduleId} -->`
  /** Merged Markdown content. */
  const { text } = upsertDelimitedBlock(existing, `# 课程笔记：${courseId}`, startMarker, endMarker, block)

  return writeCourseFile(ctx, session, config, courseId, NOTES_FILE, text, signal)
}

/**
 * Write structured post-lesson class notes for a module into `<notesDir>/<courseId>/notes.md`.
 * Rejects a second write for the same `moduleId` unless `replace` is explicitly `true`.
 * @param ctx - Cordis plugin context.
 * @param session - Calling session.
 * @param config - Resolved plugin configuration.
 * @param params - Structured class note parameters.
 * @param signal - Cancellation signal forwarded to I/O.
 * @returns Workspace-relative path to `notes.md` and whether an existing note was replaced.
 * @throws {NoteAlreadyExistsError} When a note for `moduleId` already exists and `replace` is `false`.
 */
export async function saveClassNotes(
  ctx: Context,
  session: Session | undefined,
  config: ResolvedLearningCoachConfig,
  params: {
    readonly courseId: string
    readonly moduleId: string
    readonly body: string
    readonly keyPoints: readonly string[]
    readonly pitfalls: readonly string[]
    readonly sources: readonly LearningSource[]
    readonly replace: boolean
  },
  signal?: AbortSignal,
): Promise<{ readonly notePath: string; readonly replaced: boolean }> {
  /** Workspace root path. */
  const workspaceRoot = resolveWorkspaceRoot(ctx, session)
  /** Confined paths for `notes.md`. */
  const paths = resolveCourseFilePath(workspaceRoot, config.notesDir, params.courseId, NOTES_FILE)
  /** Current contents of `notes.md`, if present. */
  const existing = await readTextIfExists(paths.absolutePath, signal)

  /** Opening delimiter uniquely identifying this module's class note. */
  const startMarker = `<!-- edu:note:start:${params.moduleId} -->`
  /** Closing delimiter for this module's class note. */
  const endMarker = `<!-- edu:note:end:${params.moduleId} -->`
  /** Whether a class note already exists for `params.moduleId`. */
  const alreadyExists = existing !== null && existing.includes(startMarker)

  if (alreadyExists && !params.replace) {
    throw new NoteAlreadyExistsError(params.moduleId)
  }

  /** Rendered Markdown block for this module's class note. */
  const block = [
    startMarker,
    `## 课堂笔记：${params.moduleId}`,
    '',
    params.body.trim(),
    '',
    '### 关键要点',
    ...(params.keyPoints.length > 0 ? params.keyPoints.map(point => `- ${point}`) : ['- （无）']),
    '',
    '### 易错点与避坑',
    ...(params.pitfalls.length > 0 ? params.pitfalls.map(pitfall => `- ${pitfall}`) : ['- （无）']),
    '',
    '### 参考来源',
    ...formatSourcesList(params.sources),
    '',
    endMarker,
  ].join('\n')

  /** Merged Markdown content preserving all other modules and teach blocks. */
  const { text, existed } = upsertDelimitedBlock(
    existing,
    `# 课程笔记：${params.courseId}`,
    startMarker,
    endMarker,
    block,
  )

  /** Workspace-relative path of the written `notes.md`. */
  const notePath = await writeCourseFile(ctx, session, config, params.courseId, NOTES_FILE, text, signal)
  return { notePath, replaced: existed }
}

/**
 * Append a graded quiz attempt record to `<notesDir>/<courseId>/quizzes.md`.
 * Embeds a structured JSON metadata comment so `edu_progress` can reliably parse history.
 * @param ctx - Cordis plugin context.
 * @param session - Calling session.
 * @param config - Resolved plugin configuration.
 * @param courseId - Validated course slug.
 * @param summary - Graded attempt summary metrics.
 * @param records - Per-question grading details.
 * @param signal - Cancellation signal forwarded to I/O.
 * @returns Workspace-relative path to `quizzes.md`.
 */
export async function appendQuizRecord(
  ctx: Context,
  session: Session | undefined,
  config: ResolvedLearningCoachConfig,
  courseId: string,
  summary: QuizAttemptSummary,
  records: readonly GradedQuestionRecord[],
  signal?: AbortSignal,
): Promise<string> {
  /** Workspace root path. */
  const workspaceRoot = resolveWorkspaceRoot(ctx, session)
  /** Confined paths for `quizzes.md`. */
  const paths = resolveCourseFilePath(workspaceRoot, config.notesDir, courseId, QUIZZES_FILE)
  /** Existing contents of `quizzes.md`, or `null` when creating it. */
  const existing = await readTextIfExists(paths.absolutePath, signal)

  /** Human-readable pass/fail badge. */
  const statusLabel = summary.passed ? '通过 (PASS)' : '未通过 (RETEACH)'
  /** Formatted score percentage string. */
  const scorePct = `${Math.round(summary.score * 100)}%`
  /** Formatted threshold percentage string. */
  const thresholdPct = `${Math.round(summary.passRatio * 100)}%`

  /** Rendered Markdown section for this attempt. */
  const entryLines: string[] = [
    `## 测验记录：${summary.moduleId} (${summary.timestamp})`,
    `<!-- edu:quiz:${JSON.stringify(summary)} -->`,
    `- **得分**：${summary.correctCount}/${summary.totalCount} (${scorePct})`,
    `- **通过阈值**：${thresholdPct}`,
    `- **结果**：${statusLabel}`,
    '',
  ]

  for (const item of records) {
    /** Checkmark or cross indicator for this question. */
    const mark = item.isCorrect ? '✅' : '❌'
    entryLines.push(`### ${mark} [${item.id}] ${item.prompt}`)
    entryLines.push(`- 你的回答：${item.learnerAnswer || '（未作答）'}`)
    entryLines.push(`- 参考答案：${item.correctAnswer}`)
    entryLines.push(`- 解析：${item.explanation}`)
    entryLines.push('')
  }

  /** Final document text after appending the new attempt section. */
  const nextContent = existing && existing.trim().length > 0
    ? `${existing.trimEnd()}\n\n---\n\n${entryLines.join('\n')}`
    : `# 测验记录：${courseId}\n\n${entryLines.join('\n')}`

  return writeCourseFile(ctx, session, config, courseId, QUIZZES_FILE, nextContent, signal)
}

/**
 * Parse all persisted quiz attempt summaries from `<notesDir>/<courseId>/quizzes.md`.
 * @param ctx - Cordis plugin context.
 * @param session - Calling session.
 * @param config - Resolved plugin configuration.
 * @param courseId - Validated course slug.
 * @param signal - Cancellation signal forwarded to `readFile`.
 * @returns Chronological list of quiz attempt summaries (empty when `quizzes.md` is absent).
 */
export async function loadQuizHistory(
  ctx: Context,
  session: Session | undefined,
  config: ResolvedLearningCoachConfig,
  courseId: string,
  signal?: AbortSignal,
): Promise<QuizAttemptSummary[]> {
  /** Workspace root path. */
  const workspaceRoot = resolveWorkspaceRoot(ctx, session)
  /** Confined path to `quizzes.md`. */
  const paths = resolveCourseFilePath(workspaceRoot, config.notesDir, courseId, QUIZZES_FILE)
  /** Raw contents of `quizzes.md`, or `null` if no quizzes have been recorded yet. */
  const raw = await readTextIfExists(paths.absolutePath, signal)
  if (raw === null) {
    return []
  }

  /** Extracted attempt summaries. */
  const attempts: QuizAttemptSummary[] = []
  /** Global regex matching structured quiz metadata comments. */
  const pattern = /<!--\s*edu:quiz:(.+?)\s*-->/g
  for (const match of raw.matchAll(pattern)) {
    try {
      /** Parsed attempt summary payload. */
      const parsed = JSON.parse(match[1]) as Partial<QuizAttemptSummary>
      if (typeof parsed.moduleId === 'string' && typeof parsed.score === 'number') {
        attempts.push({
          moduleId: parsed.moduleId,
          score: parsed.score,
          passRatio: typeof parsed.passRatio === 'number' ? parsed.passRatio : config.passRatio,
          correctCount: typeof parsed.correctCount === 'number' ? parsed.correctCount : 0,
          totalCount: typeof parsed.totalCount === 'number' ? parsed.totalCount : 0,
          passed: typeof parsed.passed === 'boolean' ? parsed.passed : parsed.score >= config.passRatio,
          timestamp: typeof parsed.timestamp === 'string' ? parsed.timestamp : '',
        })
      }
    } catch {
      // Ignore corrupted comment lines without crashing progress computation.
    }
  }

  return attempts
}
