/**
 * Tool 4: `edu_quiz` — Committed-answer-key module quiz runner and deterministic grader.
 * Uses DSH `ctx.userQuestions` for interactive Q&A collection when available, and gracefully
 * degrades to dialogue-mediated collection in headless or delegated subagent environments.
 * @module tools/edu-quiz
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import type {
  AskUserQuestionAnswer,
  AskUserQuestionItem,
  UserQuestionService,
} from '@deepseek-ai/dsh-user-questions'
import type { ResolvedLearningCoachConfig } from '../config.ts'
import { EduDomainError } from '../errors.ts'
import { assertValidCourseId, assertValidModuleId } from '../path-guard.ts'
import {
  appendQuizRecord,
  loadQuizHistory,
  loadSyllabus,
  syncSyllabusCompletions,
} from '../storage.ts'
import type {
  GradedQuestionRecord,
  QuizAttemptSummary,
  QuizNextAction,
  QuizQuestion,
} from '../types.ts'

/**
 * Normalize an answer string for deterministic case- and whitespace-insensitive comparison.
 * @param text - Raw learner or reference answer string.
 * @returns Normalized lowercase trimmed text.
 */
function normalizeAnswerText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Extract leading choice designator (e.g. `A` from `"A. Option text"` or `"A) Option"`).
 * @param text - Choice option label or learner answer.
 * @returns Uppercase option letter prefix, or `null` if none is present.
 */
function extractChoicePrefix(text: string): string | null {
  /** Match leading single ASCII letter followed by `.` `)` `、` `:` or end-of-string. */
  const match = text.trim().match(/^([A-Za-z])(?:[.)、:：\s]|$)/)
  return match ? match[1].toUpperCase() : null
}

/**
 * Remove a leading option designator (e.g. `"B. "` or `"B) "`) from an option or answer text.
 * @param text - Option label or learner answer.
 * @returns Text without its leading choice designator.
 */
function stripChoicePrefix(text: string): string {
  return text.trim().replace(/^[A-Za-z]\s*[.)、:：]\s*/, '')
}

/**
 * Extract salient keywords / tokens from an open-ended reference answer for server-side grading.
 * Supports both whitespace-delimited languages and CJK character n-grams.
 * @param reference - Committed `correctAnswer` text.
 * @returns Deduplicated list of normalized comparison tokens.
 */
function extractReferenceTokens(reference: string): string[] {
  /** Split reference answer on punctuation and whitespace into conceptual clauses. */
  const rawParts = reference
    .toLowerCase()
    .split(/[\s,，。；;、/|+()（）[\]【】]+/)
    .map(part => part.trim())
    .filter(part => part.length >= 2)

  return [...new Set(rawParts)]
}

/**
 * Grade a single learner answer deterministically against the committed answer key.
 * @param question - Quiz question containing the upfront committed `correctAnswer`.
 * @param learnerAnswer - Submitted learner response text.
 * @returns `true` if the learner answer satisfies the committed answer key.
 */
export function gradeSingleQuestion(question: QuizQuestion, learnerAnswer: string): boolean {
  /** Normalized learner response. */
  const normLearner = normalizeAnswerText(learnerAnswer)
  /** Normalized reference answer key. */
  const normCorrect = normalizeAnswerText(question.correctAnswer)

  if (normLearner.length === 0) {
    return false
  }
  if (normLearner === normCorrect) {
    return true
  }

  if (question.type === 'choice') {
    /** Declared option list, if any. */
    const options = question.options ?? []
    /** Leading option letter of learner's answer, if any. */
    const learnerPrefix = extractChoicePrefix(learnerAnswer)
    /** Leading option letter of committed answer key, if any. */
    const correctPrefix = extractChoicePrefix(question.correctAnswer)

    // 1. Both sides name the same option letter.
    if (learnerPrefix && correctPrefix && learnerPrefix === correctPrefix) {
      return true
    }

    // 2. Resolve the committed option's full text: by declared letter prefix first, then by
    //    positional mapping (A→options[0]) when the key is a bare letter paired with unprefixed
    //    options, and finally treating the key itself as the option text.
    /** Full text of the option the committed answer key designates. */
    let committedOptionText: string | undefined
    if (correctPrefix) {
      committedOptionText = options.find(opt => extractChoicePrefix(opt) === correctPrefix)
      if (!committedOptionText && correctPrefix.length === 1) {
        /** Zero-based index implied by a bare option letter (`A`→0, `B`→1, …). */
        const impliedIndex = correctPrefix.charCodeAt(0) - 'A'.charCodeAt(0)
        if (impliedIndex >= 0 && impliedIndex < options.length) {
          committedOptionText = options[impliedIndex]
        }
      }
    } else {
      committedOptionText = question.correctAnswer
    }
    if (!committedOptionText) {
      return false
    }

    // 3. Learner answered with the option text itself, verbatim or under a differing letter prefix.
    if (normalizeAnswerText(committedOptionText) === normLearner) {
      return true
    }
    /** Committed option text without its leading option letter. */
    const strippedCommitted = normalizeAnswerText(stripChoicePrefix(committedOptionText))
    /** Learner answer without its leading option letter. */
    const strippedLearner = normalizeAnswerText(stripChoicePrefix(learnerAnswer))
    return strippedCommitted.length > 0 && strippedCommitted === strippedLearner
  }

  // Open-ended deterministic rubric: check substring containment or >= 60% key-token coverage.
  if (normLearner.includes(normCorrect)) {
    return true
  }
  /** Salient tokens derived from the committed reference answer. */
  const tokens = extractReferenceTokens(question.correctAnswer)
  if (tokens.length === 0) {
    return false
  }
  /** Count of committed key tokens present in the learner's answer. */
  let hitCount = 0
  for (const token of tokens) {
    if (normLearner.includes(token)) {
      hitCount += 1
    }
  }
  return hitCount / tokens.length >= 0.6
}

/**
 * Convert quiz questions into DSH `AskUserQuestionItem[]` payloads for interactive UI collection.
 * @param questions - Validated quiz questions.
 * @returns Question items formatted for `ctx.userQuestions.ask()`.
 */
function toInteractiveQuestions(questions: readonly QuizQuestion[]): AskUserQuestionItem[] {
  return questions.map((q, index) => ({
    id: q.id,
    header: `测验第 ${index + 1}/${questions.length} 题`,
    question: q.prompt,
    ...(q.type === 'choice' && q.options && q.options.length > 0
      ? {
          options: q.options.map(option => ({ label: option })),
          multiSelect: false,
        }
      : {}),
  }))
}

/**
 * Extract plain-text learner answers keyed by question ID from a DSH `AskUserQuestionAnswer`.
 * @param response - Structured answer batch returned by `ctx.userQuestions.ask()`.
 * @returns Map from `questionId` to learner response string.
 */
function mapInteractiveAnswers(response: AskUserQuestionAnswer): Map<string, string> {
  /** Answer map keyed by question ID. */
  const answerMap = new Map<string, string>()
  for (const item of response.answers) {
    /** Joined selected labels or custom free-text response. */
    const text = item.selected.length > 0
      ? item.selected.join(', ')
      : (item.custom ?? '')
    answerMap.set(item.id, text)
  }
  return answerMap
}

/**
 * Determine whether an error thrown by `ctx.userQuestions.ask` indicates an unavailable
 * interactive channel (e.g. headless mode, delegated subagent, or no UI answerer) rather
 * than a caller abort.
 * @param error - Unknown error caught from `ctx.userQuestions.ask`.
 * @returns `true` if `edu_quiz` should degrade cleanly to chat-based questioning.
 */
function isDegradableChannelError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return true
  }
  /** Optional HarnessError machine code. */
  const code = (error as { code?: unknown }).code
  if (code === 'ASK_ABORTED' || error.name === 'AbortError') {
    return false
  }
  return true
}

/**
 * Build the `edu_quiz` DSH tool definition.
 * @param ctx - Cordis plugin context (uses optional `ctx.userQuestions` when available).
 * @param config - Resolved plugin configuration (`passRatio`, `maxQuizQuestions`, `notesDir`).
 * @returns Registry-ready `ToolDefinition` for `edu_quiz`.
 */
export function createEduQuizTool(
  ctx: Context,
  config: ResolvedLearningCoachConfig,
): ToolDefinition {
  return defineTool({
    name: 'edu_quiz',
    description:
      '在 learning-coach Skill 的【阶段 5：模块测验】调用。采用“承诺答案键”模式：模型出题前必须先填入每道题的 correctAnswer 与 explanation，服务端以此严格判分。优先通过会话交互式问答 UI 收集作答；无交互通道（headless/子代理）时自动降级返回题目，由模型在对话中代为提问并收集作答后携 answers 再次调用判分。测验达标（score >= passRatio）才会解锁下一模块。',
    parameters: {
      courseId: {
        type: 'string',
        required: true,
        description: '课程 slug。',
      },
      moduleId: {
        type: 'string',
        required: true,
        description: '被测验的模块 ID。',
      },
      questions: {
        type: 'array',
        required: true,
        description: `测验题目列表（1 至 ${config.maxQuizQuestions} 题），每题必须提前承诺 correctAnswer 与 explanation。`,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', required: true, description: '题目唯一 ID（如 q1）。' },
            type: {
              type: 'string',
              enum: ['choice', 'open'],
              required: true,
              description: '题型：choice（选择题）或 open（开放简答题）。',
            },
            prompt: { type: 'string', required: true, description: '题干文本。' },
            options: {
              type: 'array',
              description: '选择题选项列表（type 为 choice 时必填）。',
              items: { type: 'string' },
            },
            correctAnswer: {
              type: 'string',
              required: true,
              description: '模型在出题前承诺的权威参考答案，服务端将据此判分且事后不可改判。',
            },
            explanation: {
              type: 'string',
              required: true,
              description: '题目解析与纠偏要点。',
            },
          },
        },
      },
      answers: {
        type: 'array',
        description: '可选：仅在无交互通道降级后，模型于对话中收集完学习者作答再回传判分时使用。',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            questionId: { type: 'string', required: true, description: '对应的题目 ID。' },
            answer: { type: 'string', required: true, description: '学习者的原始作答内容。' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          score: { type: 'number', required: true, description: '本次测验得分率（0 到 1）。' },
          passRatio: { type: 'number', required: true, description: '配置的通过阈值（默认 0.8）。' },
          mistakes: {
            type: 'array',
            required: true,
            description: '答错或待作答的题目 ID 列表。',
            items: { type: 'string' },
          },
          nextAction: {
            type: 'string',
            enum: ['reteach', 'advance'],
            required: true,
            description: '后续教学分支：reteach（用新例子重讲薄弱点并复测错题）或 advance（进入下一模块）。',
          },
          status: {
            type: 'string',
            enum: ['graded', 'awaiting_answers'],
            required: true,
            description: 'graded 表示已完成判分落盘；awaiting_answers 表示无交互通道，需由模型在对话中代为提问。',
          },
          correctCount: { type: 'integer', required: true, description: '答对题数。' },
          totalCount: { type: 'integer', required: true, description: '总题数。' },
          quizPath: {
            oneOf: [{ type: 'string' }, { type: 'null' }],
            required: true,
            description: 'quizzes.md 工作区相对路径（降级待作答阶段为 null）。',
          },
          fallbackQuestions: {
            type: 'array',
            description: '仅降级模式下返回的待提问题目（隐藏参考答案以免提前泄露）。',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', required: true },
                type: { type: 'string', enum: ['choice', 'open'], required: true },
                prompt: { type: 'string', required: true },
                options: { type: 'array', items: { type: 'string' } },
              },
            },
          },
        },
      },
      render: (args, value) => {
        if (value.status === 'awaiting_answers') {
          /** Formatted prompt block for dialogue-mediated fallback quiz delivery. */
          const questionLines = (value.fallbackQuestions ?? []).map((q, idx) => {
            const opts = q.options && q.options.length > 0
              ? `\n   选项：${q.options.join(' | ')}`
              : ''
            return `${idx + 1}. [${q.id}] (${q.type}) ${q.prompt}${opts}`
          })
          return [
            {
              type: 'text',
              text: [
                `当前运行环境无交互式问答 UI（headless / 子代理），已自动降级为对话提问模式（模块：${args.moduleId}）。`,
                `请在对话中向学习者提出以下题目（切勿提前泄露参考答案），收集完整作答后，携带 answers 以及同一批 questions 再次调用 edu_quiz 进行服务端判分：`,
                ...questionLines,
              ].join('\n'),
            },
          ]
        }

        /** Human-readable verdict summary. */
        const verdict = value.nextAction === 'advance'
          ? '已达标（advance）：可进入下一学习模块。'
          : '未达标（reteach）：请用【新例子】重新讲解薄弱点，随后仅针对错题再次调用 edu_quiz。'

        return [
          {
            type: 'text',
            text: [
              `测验完成 ${value.correctCount}/${value.totalCount}（得分率 ${Math.round(value.score * 100)}%，通过阈值 ${Math.round(value.passRatio * 100)}%）`,
              `- 模块 ID: ${args.moduleId}`,
              `- 错题 ID: ${value.mistakes.length > 0 ? value.mistakes.join(', ') : '无'}`,
              `- 测验记录: ${value.quizPath ?? 'quizzes.md'}`,
              `- 后续动作: ${verdict}`,
            ].join('\n'),
          },
        ]
      },
      presentationMeta: (args, value) => ({
        courseId: args.courseId,
        moduleId: args.moduleId,
        correctCount: value.correctCount,
        totalCount: value.totalCount,
        score: value.score,
        passRatio: value.passRatio,
        nextAction: value.nextAction,
        status: value.status,
        quizPath: value.quizPath,
      }),
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()

      /** Validated course slug. */
      const courseId = assertValidCourseId(args.courseId)
      /** Validated module identifier. */
      const moduleId = assertValidModuleId(args.moduleId)
      /** Calling live session, if present. */
      const session = exec.agent?.session

      if (args.questions.length === 0) {
        throw new EduDomainError('questions 至少需要包含 1 道测验题。', 'EDU_QUIZ_INVALID_QUESTION')
      }
      if (args.questions.length > config.maxQuizQuestions) {
        throw new EduDomainError(
          `题目数量 (${args.questions.length}) 超过配置上限 maxQuizQuestions=${config.maxQuizQuestions}。`,
          'EDU_QUIZ_LIMIT_EXCEEDED',
        )
      }

      /** Uniqueness guard for question IDs and choice-option completeness check. */
      const seenQuestionIds = new Set<string>()
      for (const question of args.questions) {
        if (seenQuestionIds.has(question.id)) {
          throw new EduDomainError(`测验中存在重复的题目 ID："${question.id}"。`, 'EDU_QUIZ_INVALID_QUESTION')
        }
        seenQuestionIds.add(question.id)
        if (question.type === 'choice' && (!question.options || question.options.length < 2)) {
          throw new EduDomainError(
            `选择题 "${question.id}" 必须提供至少 2 个 options 选项。`,
            'EDU_QUIZ_INVALID_QUESTION',
          )
        }
        if (question.correctAnswer.trim().length === 0) {
          throw new EduDomainError(
            `题目 "${question.id}" 必须预先填入非空 correctAnswer（承诺答案键）。`,
            'EDU_QUIZ_INVALID_QUESTION',
          )
        }
      }

      /** Collected learner answers keyed by question ID, or `null` if fallback delegation is needed. */
      let learnerAnswers: Map<string, string> | null = null

      if (args.answers && args.answers.length > 0) {
        learnerAnswers = new Map<string, string>()
        for (const item of args.answers) {
          learnerAnswers.set(item.questionId, item.answer)
        }
      } else {
        /** Optional DSH interactive user-questions service looked up safely via Cordis `ctx.get`. */
        const userQuestions = ctx.get('userQuestions') as UserQuestionService | undefined
        /** Whether this invocation runs in a delegated subagent without a human UI channel. */
        const isSubagent = session?.header.origin === 'subagent'

        if (userQuestions && exec.agent && !isSubagent) {
          try {
            /** Interactive answer batch gathered from the DSH question UI. */
            const response = await userQuestions.ask({
              questions: toInteractiveQuestions(args.questions),
              agent: exec.agent,
              signal: exec.signal,
            })
            learnerAnswers = mapInteractiveAnswers(response)
          } catch (err) {
            if (!isDegradableChannelError(err)) {
              throw err
            }
            learnerAnswers = null
          }
        }
      }

      // A UI round-trip that yields no usable text is indistinguishable from an unavailable
      // channel: degrade to awaiting_answers instead of grading blanks as wrong answers and
      // persisting a bogus 0-score attempt.
      if (learnerAnswers && ![...learnerAnswers.values()].some(text => text.trim().length > 0)) {
        learnerAnswers = null
      }

      // Headless / subagent fallback: return questions (without answer keys) so model can ask in chat.
      if (!learnerAnswers) {
        return {
          score: 0,
          passRatio: config.passRatio,
          mistakes: args.questions.map(q => q.id),
          nextAction: 'reteach' as QuizNextAction,
          status: 'awaiting_answers' as const,
          correctCount: 0,
          totalCount: args.questions.length,
          quizPath: null,
          fallbackQuestions: args.questions.map(q => ({
            id: q.id,
            type: q.type,
            prompt: q.prompt,
            ...(q.options ? { options: q.options } : {}),
          })),
        }
      }

      /** Per-question deterministic grading breakdown. */
      const gradedRecords: GradedQuestionRecord[] = []
      /** IDs of questions answered incorrectly. */
      const mistakes: string[] = []
      /** Count of correctly answered questions. */
      let correctCount = 0

      for (const question of args.questions) {
        /** Learner response for this question (empty if omitted). */
        const submitted = learnerAnswers.get(question.id) ?? ''
        /** Server-side grading verdict against the committed answer key. */
        const isCorrect = gradeSingleQuestion(question, submitted)
        if (isCorrect) {
          correctCount += 1
        } else {
          mistakes.push(question.id)
        }
        gradedRecords.push({
          id: question.id,
          prompt: question.prompt,
          type: question.type,
          learnerAnswer: submitted,
          correctAnswer: question.correctAnswer,
          isCorrect,
          explanation: question.explanation,
        })
      }

      /** Total questions in this attempt. */
      const totalCount = args.questions.length
      /** Rounded score ratio in `[0, 1]`. */
      const score = Number((correctCount / totalCount).toFixed(4))
      /** Whether this attempt met or exceeded configured `passRatio`. */
      const passed = score >= config.passRatio
      /** Pedagogical next-action decision (`advance` vs `reteach`). */
      const nextAction: QuizNextAction = passed ? 'advance' : 'reteach'

      /** Persisted summary record appended into `quizzes.md`. */
      const summary: QuizAttemptSummary = {
        moduleId,
        score,
        passRatio: config.passRatio,
        correctCount,
        totalCount,
        passed,
        timestamp: new Date().toISOString(),
      }

      /** Workspace-relative path of `quizzes.md`. */
      const quizPath = await appendQuizRecord(
        ctx,
        session,
        config,
        courseId,
        summary,
        gradedRecords,
        exec.signal,
      )

      // When the module passes, immediately synchronize syllabus `[x]` checkboxes if `syllabus.md` exists.
      if (passed) {
        const syllabus = await loadSyllabus(ctx, session, config, courseId, exec.signal)
        if (syllabus) {
          /** All quiz attempts recorded so far for this course. */
          const history = await loadQuizHistory(ctx, session, config, courseId, exec.signal)
          /** Set of modules whose best score achieved the configured pass threshold. */
          const passedIds = new Set<string>(
            history.filter(item => item.score >= config.passRatio).map(item => item.moduleId),
          )
          await syncSyllabusCompletions(ctx, session, config, courseId, passedIds, exec.signal)
        }
      }

      return {
        score,
        passRatio: config.passRatio,
        mistakes,
        nextAction,
        status: 'graded' as const,
        correctCount,
        totalCount,
        quizPath,
      }
    },
  })
}
