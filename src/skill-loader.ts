/**
 * Loads the bundled `skills/learning-coach/SKILL.md` file (or applies `config.teachingProtocolOverride`)
 * and registers it with DSH `ctx.skills` when available.
 * @module skill-loader
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { SkillRegistration, SkillRegistry } from '@deepseek-ai/dsh-skill'
import type { ResolvedLearningCoachConfig } from './config.ts'

/** Canonical kebab-case skill identifier required by the DSH skill registry. */
export const LEARNING_COACH_SKILL_NAME = 'learning-coach' as const

/** Fallback routing description if frontmatter omits one. */
const DEFAULT_SKILL_DESCRIPTION =
  '当用户表达“想学/入门/搞懂一个陌生领域”时激活，按诊断→DAG路线→费曼七步讲解→课后笔记→承诺答案键测验编排深度学习。'

/**
 * Parsed representation of a `SKILL.md` file with YAML frontmatter separated from Markdown body.
 */
export interface ParsedSkillDocument {
  /** Kebab-case skill name from frontmatter. */
  readonly name: string
  /** Standalone trigger description from frontmatter. */
  readonly description: string
  /** Markdown instruction body following the frontmatter fence. */
  readonly body: string
}

/**
 * Split a `SKILL.md` UTF-8 string into frontmatter metadata (`name`, `description`) and Markdown body.
 * @param raw - Raw UTF-8 contents of `SKILL.md`.
 * @returns Parsed `name`, `description`, and trimmed `body`.
 */
export function parseSkillMarkdown(raw: string): ParsedSkillDocument {
  /** Regex matching a leading YAML frontmatter block delimited by `---`. */
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) {
    return {
      name: LEARNING_COACH_SKILL_NAME,
      description: DEFAULT_SKILL_DESCRIPTION,
      body: raw.trim(),
    }
  }

  /** Raw YAML frontmatter block text. */
  const frontmatter = match[1]
  /** Markdown body text following frontmatter. */
  const body = match[2].trim()

  /** Extracted `name:` value from frontmatter lines. */
  const nameMatch = frontmatter.match(/^name:\s*(.+)$/m)
  /** Extracted `description:` value from frontmatter lines. */
  const descMatch = frontmatter.match(/^description:\s*(.+)$/m)

  /** Strip optional matching single/double quotes around a YAML scalar. */
  const unquote = (val: string): string => val.trim().replace(/^(['"])([\s\S]*)\1$/, '$2')

  return {
    name: nameMatch ? unquote(nameMatch[1]) : LEARNING_COACH_SKILL_NAME,
    description: descMatch ? unquote(descMatch[1]) : DEFAULT_SKILL_DESCRIPTION,
    body,
  }
}

/**
 * Resolve the absolute filesystem path to the bundled `skills/learning-coach/SKILL.md`.
 * Works identically from compiled `lib/skill-loader.js` and TypeScript source `src/skill-loader.ts`.
 * @returns Absolute path to `skills/learning-coach/SKILL.md`.
 */
export function resolveBundledSkillPath(): string {
  /** Directory containing this module (`lib/` or `src/`). */
  const currentDir = dirname(fileURLToPath(import.meta.url))
  return resolve(currentDir, '..', 'skills', 'learning-coach', 'SKILL.md')
}

/**
 * Build a DSH `SkillRegistration` from the bundled `SKILL.md`, honoring `config.teachingProtocolOverride`.
 * @param config - Resolved plugin configuration.
 * @returns Ready-to-register `SkillRegistration` object.
 */
export function loadLearningCoachSkill(config: ResolvedLearningCoachConfig): SkillRegistration {
  /** Absolute path to the bundled `SKILL.md`. */
  const skillFilePath = resolveBundledSkillPath()
  /** Raw contents of the bundled `SKILL.md`. */
  const raw = readFileSync(skillFilePath, 'utf8')
  /** Parsed frontmatter and default body. */
  const parsed = parseSkillMarkdown(raw)
  /** Effective protocol body: user override replaces built-in protocol when provided. */
  const effectiveBody = config.teachingProtocolOverride ?? parsed.body

  return {
    name: parsed.name,
    description: parsed.description,
    source: 'bundled',
    provider: 'dsh-plugin-learning-coach',
    path: skillFilePath,
    resourceBase: {
      kind: 'directory',
      path: dirname(skillFilePath),
    },
    invocation: {
      modelInvocable: true,
      userInvocable: true,
    },
    content: effectiveBody,
  }
}

/**
 * Register the `learning-coach` skill into `ctx.skills` if the skill registry service is mounted.
 * Registration is effect-scoped so unloading the plugin automatically removes the skill.
 * @param ctx - Cordis plugin context.
 * @param config - Resolved plugin configuration.
 * @returns Disposer function if registered immediately, or `undefined` when deferred/unavailable.
 */
export function registerLearningCoachSkill(
  ctx: Context,
  config: ResolvedLearningCoachConfig,
): (() => void) | undefined {
  /** Preloaded skill definition ready for immediate or deferred registration. */
  const skill = loadLearningCoachSkill(config)
  /** Optional `skills` service looked up safely via Cordis `ctx.get`. */
  const registry = ctx.get('skills') as SkillRegistry | undefined
  if (registry && typeof registry.register === 'function') {
    return registry.register(skill)
  }

  // Defer registration until the `skills` service becomes available in Cordis.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['skills'], (injectedCtx) => {
      const target = injectedCtx.get('skills') as SkillRegistry | undefined
      target?.register(skill)
    })
  }
  return undefined
}
