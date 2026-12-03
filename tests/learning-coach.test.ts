/**
 * Comprehensive verification suite for `dsh-plugin-learning-coach`.
 * Covers bundle manifest, all 6 edu_* tools, DAG cycle detection, path confinement,
 * AbortSignal forwarding, duplicate-note protection, interactive + headless quiz flows,
 * session resume/fork state folding, and client UI slot registration.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { Session, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { AskUserQuestionAnswer, AskUserQuestionRequest } from '@deepseek-ai/dsh-user-questions'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as plugin from '../src/index.ts'
import * as clientPlugin from '../src/client/index.tsx'

/** Minimal mock harness context bundling registered tools, sandbox grants, skills, and userQuestions. */
interface HarnessFixture {
  /** Temporary workspace directory isolated per test. */
  workspaceDir: string
  /** Cordis root context with mock DSH services attached. */
  ctx: Context
  /** Registered tool map populated via `ctx.tools.register`. */
  tools: Map<string, ToolDefinition>
  /** Recorded `(session, directory)` grants passed to `ctx.sandboxPolicy.registerWritableRoot`. */
  writableRootGrants: Array<{ session: Session; directory: string }>
  /** Recorded skills registered into `ctx.skills.register`. */
  registeredSkills: Array<{ name: string; description: string; content: string }>
  /** Optional interactive question answerer stub. */
  askHandler?: (req: AskUserQuestionRequest) => Promise<AskUserQuestionAnswer>
}

/**
 * Create a fresh Cordis + workspace test harness for verifying `dsh-plugin-learning-coach`.
 * @param withUserQuestions - Whether to attach a mock interactive `ctx.userQuestions` service.
 * @returns Initialized fixture with temp workspace and service spies.
 */
async function createFixture(withUserQuestions = true): Promise<HarnessFixture> {
  /** Fresh isolated workspace directory under OS temp dir. */
  const workspaceDir = await mkdtemp(join(tmpdir(), 'dsh-learning-coach-'))
  /** Live Cordis context instance. */
  const ctx = new Context()
  /** Active registered tools keyed by wire name. */
  const tools = new Map<string, ToolDefinition>()
  /** Recorded writable-root registrations. */
  const writableRootGrants: Array<{ session: Session; directory: string }> = []
  /** Recorded runtime skills registered by the plugin. */
  const registeredSkills: Array<{ name: string; description: string; content: string }> = []

  const fixture: HarnessFixture = {
    workspaceDir,
    ctx,
    tools,
    writableRootGrants,
    registeredSkills,
  }

  // Provide mock DSH services on the Cordis root context.
  ctx.provide('tools')
  ctx.set('tools', {
    register(def: ToolDefinition) {
      tools.set(def.name, def)
      return () => {
        tools.delete(def.name)
      }
    },
    get(name: string) {
      return tools.get(name)
    },
    definitions() {
      return [...tools.values()]
    },
  } as unknown as Context['tools'])

  ctx.provide('sandboxPolicy')
  ctx.set('sandboxPolicy', {
    resolve: () => ({ mode: 'workspace-write', workspaceRoot: workspaceDir }),
    registerWritableRoot: (session: Session, directory: string) => {
      writableRootGrants.push({ session, directory })
      return () => {}
    },
  } as unknown as Context['sandboxPolicy'])

  ctx.provide('skills')
  ctx.set('skills', {
    register: (skill: { name: string; description: string; content: string }) => {
      registeredSkills.push(skill)
      return () => {}
    },
  } as unknown as Context['skills'])

  if (withUserQuestions) {
    ctx.provide('userQuestions')
    ctx.set('userQuestions', {
      ask: async (req: AskUserQuestionRequest) => {
        if (!fixture.askHandler) {
          throw new Error('NO_ANSWERER')
        }
        return fixture.askHandler(req)
      },
    } as unknown as Context['userQuestions'])
  }

  return fixture
}

/**
 * Create a realistic `ToolRunContext` bound to an optional DSH `Session` and `AbortSignal`.
 * @param name - Wire tool name.
 * @param args - Tool call arguments.
 * @param session - Live or restored DSH session.
 * @param signal - Cooperative abort signal.
 * @returns Tool execution context accepted by `ToolDefinition.execute`.
 */
function makeExec(
  name: string,
  args: unknown,
  session?: Session,
  signal: AbortSignal = new AbortController().signal,
): ToolRunContext {
  return {
    callId: 'call-1' as ToolRunContext['callId'],
    rootCallId: 'call-1' as ToolRunContext['rootCallId'],
    token: Symbol('exec') as ToolRunContext['token'],
    name,
    arguments: args,
    signal,
    agent: session ? ({ id: session.id, session } as unknown as ToolRunContext['agent']) : undefined,
    deferContext: () => {},
    concludeTurn: () => {},
  }
}

/**
 * Create a detached DSH `Session` with an explicit workspace `cwd` and optional `origin`.
 * @param id - Session identifier string.
 * @param cwd - Absolute workspace directory.
 * @param options - Optional seed events and subagent origin.
 * @returns Newly constructed DSH `Session`.
 */
function createTestSession(
  id: string,
  cwd: string,
  options?: { seed?: ReturnType<Session['snapshotEvents']>; origin?: 'subagent' },
): Session {
  const sessionId = SessionId(id)
  const hasSeed = Boolean(options?.seed && options.seed.length > 0)
  return Session.create(
    sessionId,
    options?.seed,
    {
      version: 4,
      id: sessionId,
      createdAt: Date.now(),
      cwd,
      isSeeded: hasSeed,
      ...(options?.origin ? { origin: options.origin } : {}),
    },
    hasSeed ? SessionLogOffset(options!.seed!.length) : undefined,
  )
}

describe('dsh-plugin-learning-coach', () => {
  let fixture: HarnessFixture

  beforeEach(async () => {
    fixture = await createFixture(true)
  })

  afterEach(async () => {
    await fixture.ctx.fiber.dispose()
    await rm(fixture.workspaceDir, { recursive: true, force: true })
  })

  it('declares a valid DSH bundle manifest pointing to an existing cordis.patch.yml and SKILL.md', async () => {
    const rootDir = resolve(process.cwd())
    const pkgJson = JSON.parse(await readFile(join(rootDir, 'package.json'), 'utf8')) as {
      dsh?: { bundle?: { patch?: string } }
      main?: string
    }

    expect(pkgJson.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(existsSync(join(rootDir, pkgJson.dsh!.bundle!.patch!))).toBe(true)
    expect(pkgJson.main).toBe('./lib/index.js')

    const skill = plugin.loadLearningCoachSkill(plugin.resolveConfig())
    expect(skill.name).toBe('learning-coach')
    expect(skill.description).toContain('入门')
    expect(skill.content).toContain('edu_diagnose')
    expect(skill.content).toContain('为什么重要')
    expect(skill.content).toContain('web_search')

    const overridden = plugin.loadLearningCoachSkill(
      plugin.resolveConfig({ teachingProtocolOverride: '# Custom Protocol\nAlways test first.' }),
    )
    expect(overridden.content).toBe('# Custom Protocol\nAlways test first.')
  })

  it('registers all 6 edu_* tools and unregisters them cleanly on unload', async () => {
    const fork = fixture.ctx.plugin(plugin, { notesDir: 'edu-notes', passRatio: 0.8 })
    await Promise.resolve()

    expect([...fixture.ctx.tools.definitions().map(d => d.name)].sort()).toEqual([
      'edu_diagnose',
      'edu_notes',
      'edu_plan',
      'edu_progress',
      'edu_quiz',
      'edu_teach',
    ])
    expect(fixture.registeredSkills.some(s => s.name === 'learning-coach')).toBe(true)

    await fork.dispose()
    expect(fixture.ctx.tools.definitions()).toHaveLength(0)
  })

  it('runs full learning lifecycle: diagnose -> plan -> teach -> notes -> quiz -> progress', async () => {
    fixture.ctx.plugin(plugin, { notesDir: 'edu-notes', passRatio: 0.8, maxQuizQuestions: 6 })
    await Promise.resolve()

    const session = createTestSession('sess-lifecycle', fixture.workspaceDir)

    // 1. edu_diagnose
    const diagnoseTool = fixture.ctx.tools.get('edu_diagnose')!
    const diagArgs = {
      topic: 'Rust Async Runtime',
      currentLevel: '了解概念',
      dailyMinutes: 40,
      deadline: '2026-12-31',
      goal: '能够理解并手写最小 executor',
      preferredStyle: '动手',
      biggestBlock: 'Pin 与自引用结构',
    }
    const diagResult = await diagnoseTool.execute(diagArgs, makeExec('edu_diagnose', diagArgs, session)) as {
      courseId: string
      profilePath: string
    }

    expect(diagResult.courseId).toBe('rust-async-runtime')
    expect(diagResult.profilePath).toBe('edu-notes/rust-async-runtime/diagnosis.json')
    expect(fixture.writableRootGrants.length).toBe(1)
    expect(fixture.writableRootGrants[0].directory).toBe(join(fixture.workspaceDir, 'edu-notes'))
    expect(plugin.readEduModeState(session)).toEqual({ active: true, courseId: 'rust-async-runtime' })

    // 2. edu_plan (valid DAG)
    const planTool = fixture.ctx.tools.get('edu_plan')!
    const planArgs = {
      courseId: diagResult.courseId,
      modules: [
        {
          id: 'm2-pin',
          title: 'Pin 与自引用安全',
          goal: '理解 Unpin 与 Pin<&mut T>',
          estimatedMinutes: 35,
          prerequisites: ['m1-future'],
          selfTestCriteria: '能解释为何状态机跨 await 需要 Pin',
        },
        {
          id: 'm1-future',
          title: 'Future Trait 与轮询模型',
          goal: '掌握 poll 与 Waker 机制',
          estimatedMinutes: 30,
          prerequisites: [],
          selfTestCriteria: '手写一个倒计时 Future',
        },
      ],
    }
    const planResult = await planTool.execute(planArgs, makeExec('edu_plan', planArgs, session)) as {
      syllabusPath: string
      moduleCount: number
    }
    expect(planResult).toEqual({
      syllabusPath: 'edu-notes/rust-async-runtime/syllabus.md',
      moduleCount: 2,
    })

    // 3. edu_teach + pure presentCall / presentResult
    const teachTool = fixture.ctx.tools.get('edu_teach')!
    const teachArgs = {
      courseId: diagResult.courseId,
      moduleId: 'm1-future',
      content: {
        sections: [
          { type: 'analogy', body: 'Waker 就像餐厅叫号器，避免你不断站在柜台轮询。' },
          { type: 'code', body: 'trait Future { type Output; fn poll(self: Pin<&mut Self>, cx: &mut Context<\'_>) -> Poll<Self::Output>; }' },
        ],
        keyTakeaways: ['Rust Future 是惰性拉取模型'],
        misconceptions: ['Future 创建后会自动在后台线程运行'],
        sources: [{ title: 'The Rust Async Book', url: 'https://rust-lang.github.io/async-book/' }],
      },
    }
    const teachResult = await teachTool.execute(teachArgs, makeExec('edu_teach', teachArgs, session)) as {
      moduleId: string
      notePath: string
      sectionCount: number
    }
    expect(teachResult).toEqual({
      moduleId: 'm1-future',
      notePath: 'edu-notes/rust-async-runtime/notes.md',
      sectionCount: 2,
    })

    const callView = teachTool.presentCall?.(teachArgs)
    expect(callView?.card).toBe('generic')
    const resultMeta = teachTool.output.presentationMeta?.(teachArgs, teachResult)
    const resultView = teachTool.presentResult?.(teachArgs, {
      isError: false,
      content: teachTool.output.render(teachArgs, teachResult),
      meta: resultMeta,
    }) as { card: string; title?: string; locations?: Array<{ path: string }> }
    expect(resultView.card).toBe('generic')
    expect(resultView.title).toBe('教学内容已落盘')
    expect(resultView.locations).toEqual([{ path: 'edu-notes/rust-async-runtime/notes.md' }])

    // 4. edu_notes first write succeeds; second write without replace fails; with replace: true succeeds
    const notesTool = fixture.ctx.tools.get('edu_notes')!
    const noteArgs = {
      courseId: diagResult.courseId,
      moduleId: 'm1-future',
      body: 'Future 通过 poll 驱动状态机推进。',
      keyPoints: ['Poll::Pending 必须注册 Waker'],
      pitfalls: ['忘记 wake() 会导致任务永久挂起'],
      sources: [{ title: 'std::future::Future', url: 'https://doc.rust-lang.org/std/future/trait.Future.html' }],
    }
    const firstNote = await notesTool.execute(noteArgs, makeExec('edu_notes', noteArgs, session)) as {
      replaced: boolean
    }
    expect(firstNote.replaced).toBe(false)

    await expect(
      notesTool.execute(noteArgs, makeExec('edu_notes', noteArgs, session)),
    ).rejects.toThrow(/replace: true/)

    const replacedNote = await notesTool.execute(
      { ...noteArgs, body: '修订版课堂笔记', replace: true },
      makeExec('edu_notes', { ...noteArgs, replace: true }, session),
    ) as { replaced: boolean }
    expect(replacedNote.replaced).toBe(true)

    // 5a. edu_quiz (failing attempt -> reteach, syllabus stays [ ])
    const quizTool = fixture.ctx.tools.get('edu_quiz')!
    const quizQuestions = [
      {
        id: 'q1',
        type: 'choice',
        prompt: 'Rust 的 Future 属于哪种执行模型？',
        options: ['A. 基于 poll 的惰性拉取模型', 'B. 创建即执行的急切推送模型'],
        correctAnswer: 'A',
        explanation: 'Rust Future 不被 poll 就不会推进。',
      },
      {
        id: 'q2',
        type: 'open',
        prompt: '返回 Poll::Pending 前必须完成什么操作？',
        correctAnswer: '注册 Waker 以便就绪时唤醒 executor',
        explanation: '否则 executor 不知道何时再次 poll。',
      },
    ]

    fixture.askHandler = async () => ({
      answers: [
        { id: 'q1', selected: ['B. 创建即执行的急切推送模型'] },
        { id: 'q2', selected: [], custom: '什么都不用做' },
      ],
    })
    const failQuiz = await quizTool.execute(
      { courseId: diagResult.courseId, moduleId: 'm1-future', questions: quizQuestions },
      makeExec('edu_quiz', {}, session),
    ) as { score: number; nextAction: string; mistakes: string[] }
    expect(failQuiz.score).toBe(0)
    expect(failQuiz.nextAction).toBe('reteach')
    expect(failQuiz.mistakes).toEqual(['q1', 'q2'])

    const progressTool = fixture.ctx.tools.get('edu_progress')!
    const midProgress = await progressTool.execute(
      { courseId: diagResult.courseId },
      makeExec('edu_progress', { courseId: diagResult.courseId }, session),
    ) as { completed: string[]; pending: string[]; nextModule: { id: string } | null; quizBacklog: string[] }
    expect(midProgress.completed).toEqual([])
    expect(midProgress.quizBacklog).toEqual(['m1-future'])
    expect(midProgress.nextModule?.id).toBe('m1-future')

    // 5b. edu_quiz (passing attempt -> advance, syllabus marks [x])
    fixture.askHandler = async () => ({
      answers: [
        { id: 'q1', selected: ['A. 基于 poll 的惰性拉取模型'] },
        { id: 'q2', selected: [], custom: '必须注册 Waker 以便就绪时唤醒 executor' },
      ],
    })
    const passQuiz = await quizTool.execute(
      { courseId: diagResult.courseId, moduleId: 'm1-future', questions: quizQuestions },
      makeExec('edu_quiz', {}, session),
    ) as { score: number; nextAction: string; mistakes: string[] }
    expect(passQuiz.score).toBe(1)
    expect(passQuiz.nextAction).toBe('advance')
    expect(passQuiz.mistakes).toEqual([])

    const afterProgress = await progressTool.execute(
      { courseId: diagResult.courseId },
      makeExec('edu_progress', { courseId: diagResult.courseId }, session),
    ) as { completed: string[]; pending: string[]; nextModule: { id: string } | null; quizBacklog: string[] }
    expect(afterProgress.completed).toEqual(['m1-future'])
    expect(afterProgress.pending).toEqual(['m2-pin'])
    expect(afterProgress.nextModule?.id).toBe('m2-pin')
    expect(afterProgress.quizBacklog).toEqual([])

    const syllabusText = await readFile(
      join(fixture.workspaceDir, 'edu-notes/rust-async-runtime/syllabus.md'),
      'utf8',
    )
    expect(syllabusText).toContain('- [x] `m1-future`')
    expect(syllabusText).toContain('- [ ] `m2-pin`')
  })

  it('rejects cyclic DAG prerequisites in edu_plan with a readable cycle conflict', async () => {
    fixture.ctx.plugin(plugin)
    await Promise.resolve()

    const planTool = fixture.ctx.tools.get('edu_plan')!
    const cyclicArgs = {
      courseId: 'graph-theory',
      modules: [
        { id: 'm1', title: 'A', goal: 'G1', estimatedMinutes: 20, prerequisites: ['m2'], selfTestCriteria: 'S1' },
        { id: 'm2', title: 'B', goal: 'G2', estimatedMinutes: 20, prerequisites: ['m1'], selfTestCriteria: 'S2' },
      ],
    }

    await expect(
      planTool.execute(cyclicArgs, makeExec('edu_plan', cyclicArgs)),
    ).rejects.toThrow(/m1 -> m2 -> m1/)

    const finalized = planTool.finalizeContent?.(
      makeExec('edu_plan', cyclicArgs),
      {
        isError: true,
        error: {
          message: '冲突环路：m1 -> m2 -> m1',
          info: { name: 'DagCycleError', code: 'EDU_DAG_CYCLE' },
        },
        content: [{ type: 'text', text: 'raw' }],
      },
    )
    expect(finalized?.[0]).toMatchObject({ type: 'text' })
    expect((finalized?.[0] as { text: string }).text).toContain('依赖环冲突')
  })

  it('degrades edu_quiz gracefully in headless/subagent environments and grades submitted answers', async () => {
    const headless = await createFixture(false)
    try {
      headless.ctx.plugin(plugin, { passRatio: 0.5 })
      await Promise.resolve()

      const subagentSession = createTestSession('sess-sub', headless.workspaceDir, { origin: 'subagent' })
      const quizTool = headless.ctx.tools.get('edu_quiz')!
      const questions = [
        {
          id: 'q1',
          type: 'choice',
          prompt: 'HTTP 200 表示什么？',
          options: ['A. 成功', 'B. 未找到'],
          correctAnswer: 'A',
          explanation: '200 OK 表示请求成功。',
        },
      ]

      // First call without answers degrades cleanly instead of failing.
      const degraded = await quizTool.execute(
        { courseId: 'http-basics', moduleId: 'm1', questions },
        makeExec('edu_quiz', {}, subagentSession),
      ) as { status: string; fallbackQuestions?: Array<{ id: string; correctAnswer?: string }> }
      expect(degraded.status).toBe('awaiting_answers')
      expect(degraded.fallbackQuestions).toHaveLength(1)
      expect(degraded.fallbackQuestions?.[0].correctAnswer).toBeUndefined()

      // Second call with collected answers grades deterministically on server.
      const graded = await quizTool.execute(
        {
          courseId: 'http-basics',
          moduleId: 'm1',
          questions,
          answers: [{ questionId: 'q1', answer: 'A. 成功' }],
        },
        makeExec('edu_quiz', {}, subagentSession),
      ) as { status: string; score: number; nextAction: string }
      expect(graded.status).toBe('graded')
      expect(graded.score).toBe(1)
      expect(graded.nextAction).toBe('advance')
    } finally {
      await headless.ctx.fiber.dispose()
      await rm(headless.workspaceDir, { recursive: true, force: true })
    }
  })

  it('grades bare-letter answer keys against unprefixed option text and degrades on blank answers', async () => {
    fixture.ctx.plugin(plugin)
    await Promise.resolve()

    const session = createTestSession('sess-grading', fixture.workspaceDir)
    const quizTool = fixture.ctx.tools.get('edu_quiz')!
    // Real-world model output: options carry no letter prefix while the committed key is a bare letter.
    const questions = [
      {
        id: 'q1',
        type: 'choice',
        prompt: 'Rust 的 enum 本质是什么？',
        options: ['运行时的整型常量', '带判别标签、变体可携带数据的联合体'],
        correctAnswer: 'B',
        explanation: 'Rust enum 是 tagged union。',
      },
    ]

    // The interactive UI returns the full option text; it must still match the bare-letter key.
    fixture.askHandler = async () => ({
      answers: [{ id: 'q1', selected: ['带判别标签、变体可携带数据的联合体'] }],
    })
    const graded = await quizTool.execute(
      { courseId: 'quiz-grading', moduleId: 'm1', questions },
      makeExec('edu_quiz', {}, session),
    ) as { status: string; score: number; nextAction: string }
    expect(graded.status).toBe('graded')
    expect(graded.score).toBe(1)
    expect(graded.nextAction).toBe('advance')

    // A blank UI round-trip must degrade instead of persisting a bogus 0-score attempt.
    fixture.askHandler = async () => ({
      answers: [{ id: 'q1', selected: [] }],
    })
    const blank = await quizTool.execute(
      { courseId: 'quiz-grading', moduleId: 'm2', questions },
      makeExec('edu_quiz', {}, session),
    ) as { status: string; quizPath: string | null; fallbackQuestions?: unknown[] }
    expect(blank.status).toBe('awaiting_answers')
    expect(blank.quizPath).toBeNull()
    expect(blank.fallbackQuestions).toHaveLength(1)

    const quizLog = await readFile(
      join(fixture.workspaceDir, 'edu-notes/quiz-grading/quizzes.md'),
      'utf8',
    )
    expect(quizLog).not.toContain('"moduleId":"m2"')
  })

  it('recovers session edu/mode state and course progress across resume and fork', async () => {
    fixture.ctx.plugin(plugin)
    await Promise.resolve()

    const original = createTestSession('sess-origin', fixture.workspaceDir)
    const diagnoseTool = fixture.ctx.tools.get('edu_diagnose')!
    const planTool = fixture.ctx.tools.get('edu_plan')!
    const progressTool = fixture.ctx.tools.get('edu_progress')!

    const diag = await diagnoseTool.execute(
      {
        topic: 'Compilers 101',
        currentLevel: '零基础',
        dailyMinutes: 30,
        deadline: null,
        goal: '实现词法与语法分析器',
        preferredStyle: '混合',
      },
      makeExec('edu_diagnose', {}, original),
    ) as { courseId: string }

    await planTool.execute(
      {
        courseId: diag.courseId,
        modules: [
          { id: 'm1-lexer', title: '词法分析', goal: 'Tokenize', estimatedMinutes: 30, prerequisites: [], selfTestCriteria: '实现 Lexer' },
        ],
      },
      makeExec('edu_plan', {}, original),
    )

    // Simulate resume/fork by seeding a fresh Session from the original session's event log.
    const forked = createTestSession('sess-forked', fixture.workspaceDir, {
      seed: original.snapshotEvents(),
    })

    // Last-one-wins fold recovers active learning state immediately.
    expect(plugin.readEduModeState(forked)).toEqual({ active: true, courseId: 'compilers-101' })

    // Emitting session/created re-registers the runtime writable root for the forked session.
    const grantsBefore = fixture.writableRootGrants.length
    fixture.ctx.emit('session/created', forked)
    await new Promise(resolveTick => setTimeout(resolveTick, 20))
    expect(fixture.writableRootGrants.length).toBeGreaterThan(grantsBefore)
    expect(fixture.writableRootGrants.at(-1)?.session).toBe(forked)

    // Course progress is seamlessly recovered from workspace files in the forked session.
    const recoveredProgress = await progressTool.execute(
      { courseId: 'compilers-101' },
      makeExec('edu_progress', { courseId: 'compilers-101' }, forked),
    ) as { nextModule: { id: string } | null }
    expect(recoveredProgress.nextModule?.id).toBe('m1-lexer')
  })

  it('enforces strict path boundaries and cooperative AbortSignal cancellation', async () => {
    fixture.ctx.plugin(plugin)
    await Promise.resolve()

    const notesTool = fixture.ctx.tools.get('edu_notes')!

    // Path traversal and absolute paths must be rejected.
    for (const badCourseId of ['../escape', '/etc/passwd', 'a/b', '..']) {
      await expect(
        notesTool.execute(
          {
            courseId: badCourseId,
            moduleId: 'm1',
            body: 'x',
            keyPoints: [],
            pitfalls: [],
            sources: [],
          },
          makeExec('edu_notes', {}),
        ),
      ).rejects.toThrow()
    }

    // Aborted signal cancels before touching disk.
    const controller = new AbortController()
    controller.abort(new Error('user cancelled'))
    await expect(
      notesTool.execute(
        {
          courseId: 'valid-course',
          moduleId: 'm1',
          body: 'should not write',
          keyPoints: [],
          pitfalls: [],
          sources: [],
        },
        makeExec('edu_notes', {}, undefined, controller.signal),
      ),
    ).rejects.toThrow(/user cancelled/)
    expect(existsSync(join(fixture.workspaceDir, 'edu-notes/valid-course/notes.md'))).toBe(false)
  })

  it('registers sidebar panellist, main studio page, and session shell slots', () => {
    const registrations: Array<{ options: Record<string, unknown>; component: unknown }> = []
    const registerSpy = vi.fn((options: Record<string, unknown>, component: unknown) => {
      registrations.push({ options, component })
      return () => {}
    })
    const injectSpy = vi.fn((_slotName: string, setup: () => void) => {
      setup()
      return () => {}
    })

    const mockClientCtx = {
      slots: {
        inject: injectSpy,
        register: registerSpy,
      },
    } as unknown as Context

    clientPlugin.apply(mockClientCtx)

    expect(injectSpy).toHaveBeenCalledWith('sidebar.panellist', expect.any(Function))
    expect(injectSpy).toHaveBeenCalledWith('main', expect.any(Function))
    expect(registrations).toHaveLength(3)
    expect(registrations[0]?.options).toEqual({
      name: 'sidebar.panellist',
      id: 'learning-coach',
      order: 50,
      label: '知识学习助手',
    })
    expect(registrations[1]?.options).toEqual({
      name: 'main',
      key: 'learning-coach',
      children: {
        'learning-coach.session-shell': { kind: 'single', scope: 'session-maybe' },
      },
    })
    expect(registrations[1]?.component).toBe(clientPlugin.LearningCoachWorkspace)
    expect(registrations[2]?.options).toEqual({
      name: 'learning-coach.session-shell',
    })
    expect(registrations[2]?.component).toBe(clientPlugin.LearningCoachSessionShell)
  })
})
