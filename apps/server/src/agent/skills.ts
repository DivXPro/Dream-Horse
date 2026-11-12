import { readdirSync, readFileSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { parse } from 'yaml'
import type { AgentLocale } from '../i18n/locale.js'

/**
 * 默认 Agent Skills 目录(基于 import.meta.url,仅未打包场景安全;
 * bundling 后 import.meta.url 不可信,宿主应显式注入 skillsDir)。
 * 用函数而非顶层常量,避免 CJS bundle 在模块加载时就求值。
 */
export function defaultAgentSkillsDir(): URL {
  return new URL('../../agent-skills/', import.meta.url)
}

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SKILL_REFERENCE = /^references\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/
const REFERENCE_LINK = /\]\((references\/[A-Za-z0-9][A-Za-z0-9._-]*\.md)\)/g

export type AgentSkillErrorCode = 'SKILL_NOT_FOUND' | 'SKILL_INVALID' | 'SKILL_PATH_NOT_ALLOWED' | 'SKILL_DOCUMENT_UNAVAILABLE'

export class AgentSkillError extends Error {
  constructor(public code: AgentSkillErrorCode, message: string) {
    super(message)
    this.name = 'AgentSkillError'
  }
}

export type AgentSkillSummary = {
  id: string
  description: string
  version: string
}

export type AgentSkillDocument = Omit<AgentSkillSummary, 'id'> & {
  skillId: string
  path: string
  content: string
  references: string[]
}

type AgentSkillPackage = AgentSkillSummary & {
  root: URL
  body: string
  references: string[]
}

function readPackage(skillId: string, skillsDir: URL): AgentSkillPackage {
  if (!SKILL_NAME.test(skillId) || skillId.length > 64) {
    throw new AgentSkillError('SKILL_NOT_FOUND', `unknown skill: ${skillId}`)
  }
  const root = new URL(`${skillId}/`, skillsDir)
  let source: string
  try {
    source = readFileSync(new URL('SKILL.md', root), 'utf8')
  } catch {
    throw new AgentSkillError('SKILL_NOT_FOUND', `skill not found: ${skillId}`)
  }
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) throw new AgentSkillError('SKILL_INVALID', `invalid SKILL.md frontmatter: ${skillId}`)
  try {
    const metadata = parse(match[1]!) as { name?: unknown; description?: unknown; metadata?: { version?: unknown } }
    if (metadata?.name !== skillId) throw new Error('name must match the directory')
    if (typeof metadata.description !== 'string' || !metadata.description.trim() || metadata.description.length > 1024) {
      throw new Error('description must contain 1-1024 characters')
    }
    if (typeof metadata.metadata?.version !== 'string' || !metadata.metadata.version.trim()) {
      throw new Error('metadata.version must be a non-empty string')
    }
    const body = source.slice(match[0].length).trim()
    return {
      id: skillId,
      description: metadata.description.trim(),
      version: metadata.metadata.version,
      root,
      body,
      references: [...body.matchAll(REFERENCE_LINK)].map((link) => link[1]!),
    }
  } catch (error) {
    if (error instanceof AgentSkillError) throw error
    throw new AgentSkillError('SKILL_INVALID', `invalid skill ${skillId}: ${error instanceof Error ? error.message : 'invalid metadata'}`)
  }
}

function warnChineseSkillFallback(locale: AgentLocale, skillId: string, path: string): void {
  if (locale !== 'zh-CN') {
    console.warn(`[agent] localized skill document unavailable, using Chinese fallback: ${skillId}/${path}`)
  }
}

export function discoverAgentSkills(
  skillsDir: URL = defaultAgentSkillsDir(),
  locale: AgentLocale = 'zh-CN',
): AgentSkillSummary[] {
  let entries: Dirent[]
  try {
    entries = readdirSync(skillsDir, { withFileTypes: true })
  } catch {
    return []
  }
  const skills: AgentSkillSummary[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const { id, description, version } = readPackage(entry.name, skillsDir)
      warnChineseSkillFallback(locale, id, 'SKILL.md')
      skills.push({ id, description, version })
    } catch (error) {
      console.warn(`[agent] skill package skipped: ${entry.name}: ${error instanceof Error ? error.message : 'invalid package'}`)
    }
  }
  return skills.sort((a, b) => a.id.localeCompare(b.id))
}

export function loadAgentSkillDocument(
  skillId: string,
  path: string = 'SKILL.md',
  skillsDir: URL = defaultAgentSkillsDir(),
  locale: AgentLocale = 'zh-CN',
): AgentSkillDocument {
  const skill = readPackage(skillId, skillsDir)
  if (path === 'SKILL.md') {
    warnChineseSkillFallback(locale, skill.id, path)
    return { skillId: skill.id, description: skill.description, version: skill.version, path, content: skill.body, references: skill.references }
  }
  if (!SKILL_REFERENCE.test(path) || !skill.references.includes(path)) {
    throw new AgentSkillError('SKILL_PATH_NOT_ALLOWED', `reference is not declared in SKILL.md: ${path}`)
  }
  try {
    const content = readFileSync(new URL(path, skill.root), 'utf8').trim()
    warnChineseSkillFallback(locale, skill.id, path)
    return { skillId: skill.id, description: skill.description, version: skill.version, path, content, references: skill.references }
  } catch {
    throw new AgentSkillError('SKILL_DOCUMENT_UNAVAILABLE', `skill document unavailable: ${skillId}/${path}`)
  }
}
