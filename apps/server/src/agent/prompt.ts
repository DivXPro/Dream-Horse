import { readFileSync } from 'node:fs'
import type { AgentLocale } from '../i18n/locale.js'
import { defaultAgentSkillsDir, discoverAgentSkills } from './skills.js'
import * as en from './prompts/en.js'
import * as ja from './prompts/ja.js'
import * as ru from './prompts/ru.js'
import * as zhCN from './prompts/zh-CN.js'

const PROMPTS = {
  'zh-CN': zhCN,
  en,
  ja,
  ru,
} as const

/**
 * Read a guide file, falling back by language: a locale-specific file, then the
 * English copy, then the Chinese original. ja/ru personas deliberately point at
 * `*.en.md`, so this chain only matters if a translated guide is added later.
 */
function readGuide(file: string, skillsDir: URL, locale: AgentLocale): string | undefined {
  const read = (name: string): string | undefined => {
    try {
      return readFileSync(new URL(name, skillsDir), 'utf8').trim()
    } catch {
      return undefined
    }
  }
  const direct = read(file)
  if (direct !== undefined) return direct
  const base = file.replace(/\.(?:en|ja|ru)\.md$/, '.md')
  for (const fallback of new Set([`${base.replace(/\.md$/, '')}.en.md`, base])) {
    const body = read(fallback)
    if (body !== undefined) {
      console.warn(`[agent] localized guide file unavailable, falling back: ${file} -> ${fallback}`)
      return body
    }
  }
  console.warn(`[agent] guide file missing, skipped: ${file}`)
  return undefined
}

export function buildAgentSystemPrompt(
  skillsDir: URL = defaultAgentSkillsDir(),
  locale: AgentLocale = 'zh-CN',
): string {
  const copy = PROMPTS[locale]
  const sections = [copy.PERSONA]
  for (const [file, title] of copy.GUIDE_FILES) {
    const body = readGuide(file, skillsDir, locale)
    if (body !== undefined) sections.push(`## ${title}\n\n${body}`)
  }
  const skills = discoverAgentSkills(skillsDir, locale)
  if (skills.length > 0) {
    const catalog = skills.map((skill) => `- ${skill.id} (version ${skill.version}): ${skill.description}`).join('\n')
    sections.push(`## ${copy.SKILLS_SECTION_HEADER}\n\n${copy.SKILLS_SECTION_INSTRUCTION}\n\n${catalog}`)
  }
  return sections.join('\n\n')
}

/** Per-locale title of the request-scoped「用户当前状态」section appended by the chat route. */
export function contextSectionHeader(locale: AgentLocale): string {
  return PROMPTS[locale].CONTEXT_SECTION_HEADER
}
