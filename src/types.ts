/**
 * Shared domain types for learner diagnosis, syllabus planning, lessons, quizzes, notes, and progress.
 * @module types
 */

/** Learner self-reported familiarity levels accepted by `edu_diagnose`. */
export type LearnerLevel = '零基础' | '了解概念' | '有相关经验'

/** Learner preferred study styles accepted by `edu_diagnose`. */
export type LearningStyle = '视觉' | '文本' | '动手' | '混合'

/** Content block types supported inside `edu_teach` lesson sections. */
export type TeachSectionType = 'prose' | 'code' | 'mermaid' | 'analogy'

/** Supported quiz question formats in `edu_quiz`. */
export type QuizQuestionType = 'choice' | 'open'

/** Recommended pedagogical action after grading a quiz. */
export type QuizNextAction = 'reteach' | 'advance'

/**
 * Structured learner profile persisted to `diagnosis.json`.
 */
export interface DiagnosisProfile {
  /** Stable URL-safe course identifier (`<course-slug>`). */
  courseId: string
  /** Domain or subject the learner wants to master. */
  topic: string
  /** Baseline familiarity level of the learner. */
  currentLevel: LearnerLevel
  /** Daily available study time in minutes. */
  dailyMinutes: number
  /** Target completion date in ISO-8601 format, or `null` if open-ended. */
  deadline: string | null
  /** Concrete learning outcome the learner aims to achieve. */
  goal: string
  /** Preferred modality for explanations and practice. */
  preferredStyle: LearningStyle
  /** Optional biggest blocker or misconception reported during intake. */
  biggestBlock?: string
  /** ISO-8601 timestamp when diagnosis was recorded. */
  updatedAt: string
}

/**
 * Single learning module entry inside a course syllabus DAG.
 */
export interface SyllabusModule {
  /** Unique module slug within the course (e.g. `m1-foundations`). */
  id: string
  /** Concise human-readable title of the module. */
  title: string
  /** Specific mastery goal for this module. */
  goal: string
  /** Estimated study time in minutes. */
  estimatedMinutes: number
  /** IDs of prerequisite modules that must be mastered beforehand. */
  prerequisites: string[]
  /** Verifiable self-test criterion demonstrating module mastery. */
  selfTestCriteria: string
}

/**
 * Parsed syllabus entry combining module metadata with its completion checkbox state.
 */
export interface ParsedSyllabusModule extends SyllabusModule {
  /** Whether the module is currently marked `[x]` in `syllabus.md`. */
  completed: boolean
}

/**
 * Authoritative reference source cited in lessons or class notes.
 */
export interface LearningSource {
  /** Human-readable title of the textbook, paper, standard, or course page. */
  title: string
  /** Verifiable URL retrieved via `web_search` or `web_fetch`. */
  url: string
}

/**
 * One typed teaching block emitted by the model and persisted via `edu_teach`.
 */
export interface TeachSection {
  /** Structural block kind (`prose`, `code`, `mermaid`, or `analogy`). */
  type: TeachSectionType
  /** Markdown or code/diagram body of the section. */
  body: string
}

/**
 * Structured lesson payload passed to `edu_teach`.
 */
export interface TeachContent {
  /** Ordered explanation sections following the Feynman teaching protocol. */
  sections: TeachSection[]
  /** High-signal takeaways for the module. */
  keyTakeaways: string[]
  /** Common misconceptions explicitly debunked in the lesson. */
  misconceptions: string[]
  /** Verified external sources retrieved during preparation. */
  sources: LearningSource[]
}

/**
 * Single quiz question with model-committed answer key and explanation.
 */
export interface QuizQuestion {
  /** Unique question identifier within this quiz batch. */
  id: string
  /** Question format: multiple-choice or open-ended. */
  type: QuizQuestionType
  /** Question stem presented to the learner. */
  prompt: string
  /** Selectable choices (required when `type === 'choice'`). */
  options?: string[]
  /** Committed authoritative answer key used for server-side grading. */
  correctAnswer: string
  /** Detailed explanation shown after grading or during remediation. */
  explanation: string
}

/**
 * Learner response for a single quiz question (used in fallback submission mode).
 */
export interface LearnerQuizAnswer {
  /** Identifier matching `QuizQuestion.id`. */
  questionId: string
  /** Learner's chosen option label or free-text answer. */
  answer: string
}

/**
 * Graded result for one individual quiz question.
 */
export interface GradedQuestionRecord {
  /** Question identifier. */
  id: string
  /** Question prompt text. */
  prompt: string
  /** Question type (`choice` or `open`). */
  type: QuizQuestionType
  /** Learner's submitted answer text. */
  learnerAnswer: string
  /** Committed reference answer key. */
  correctAnswer: string
  /** Whether the answer passed server-side grading. */
  isCorrect: boolean
  /** Explanation associated with the question. */
  explanation: string
}

/**
 * Persisted attempt summary parsed from `quizzes.md`.
 */
export interface QuizAttemptSummary {
  /** Target module identifier. */
  moduleId: string
  /** Achieved score ratio in `[0, 1]`. */
  score: number
  /** Passing ratio applied at grading time. */
  passRatio: number
  /** Number of correctly answered questions. */
  correctCount: number
  /** Total number of questions in the attempt. */
  totalCount: number
  /** Whether `score >= passRatio`. */
  passed: boolean
  /** ISO-8601 timestamp of the attempt. */
  timestamp: string
}

/**
 * Session-level learning mode state stored in the DSH session event log (`edu/mode`).
 */
export interface EduModeState {
  /** Whether structured learning mode is currently active for the session. */
  active: boolean
  /** Currently active course slug, or `null` when no course is selected. */
  courseId: string | null
}
