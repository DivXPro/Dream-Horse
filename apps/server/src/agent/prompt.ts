import { readFileSync } from 'node:fs'
import type { AgentLocale } from '../i18n/locale.js'
import { defaultAgentSkillsDir, discoverAgentSkills } from './skills.js'
import * as en from './prompts/en.js'
import * as zhCN from './prompts/zh-CN.js'

const PROMPTS = {
  'zh-CN': zhCN,
  en,
} as const

function readGuide(file: string, skillsDir: URL, locale: AgentLocale): string | undefined {
  try {
    return readFileSync(new URL(file, skillsDir), 'utf8').trim()
  } catch {
    if (locale === 'en') {
      const fallbackFile = file.replace(/\.en\.md$/, '.md')
      console.warn(`[agent] localized guide file unavailable, using Chinese fallback: ${file} -> ${fallbackFile}`)
      try {
        return readFileSync(new URL(fallbackFile, skillsDir), 'utf8').trim()
      } catch {
        // The common missing-guide warning below covers a missing fallback too.
      }
    }
    console.warn(`[agent] guide file missing, skipped: ${file}`)
    return undefined
  }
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
