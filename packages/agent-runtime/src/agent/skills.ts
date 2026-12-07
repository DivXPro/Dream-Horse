import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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
const SKILL_GROUPS = ['system', 'creative'] as const
type AgentSkillGroup = typeof SKILL_GROUPS[number]

export type AgentCreativeSkillPaths = {
  bundledDir: URL
  editableDir?: URL
}

export type AgentSkillErrorCode = 'SKILL_NOT_FOUND' | 'SKILL_INVALID' | 'SKILL_PATH_NOT_ALLOWED' | 'SKILL_DOCUMENT_UNAVAILABLE'

export class AgentSkillError extends Error {
  constructor(public code: AgentSkillErrorCode, message: string) {
    super(message)
    this.name = 'AgentSkillError'
  }
}

export type AgentSkillSummary = {
  id: string
  group: AgentSkillGroup
  description: string
  version: string
}

export type AgentPluginSkill = Pick<AgentSkillSummary, 'id' | 'group' | 'version'> & {
  root: URL
  preferEditable?: boolean
}

export type AgentPluginCapabilities = {
  skills: readonly AgentPluginSkill[]
  tools: ReadonlySet<string>
}

export type AgentSkillDocument = Omit<AgentSkillSummary, 'id' | 'group'> & {
  skillId: string
  path: string
  content: string
  references: string[]
}

type AgentSkillPackage = AgentSkillSummary & {
  root: URL
  body: string
  references: string[]
  plugin?: AgentPluginSkill
}

function skillRoots(skillsDir: URL, creativeSkills?: AgentCreativeSkillPaths): Record<AgentSkillGroup, URL> {
  return {
    system: new URL('system/', skillsDir),
    creative: creativeSkills?.bundledDir ?? new URL('creative/', skillsDir),
  }
}

function readPackage(
  skillId: string, roots: Record<AgentSkillGroup, URL>, plugins: readonly AgentPluginSkill[],
): AgentSkillPackage {
  if (!SKILL_NAME.test(skillId) || skillId.length > 64) {
    throw new AgentSkillError('SKILL_NOT_FOUND', `unknown skill: ${skillId}`)
  }
  const groups = SKILL_GROUPS.filter((group) =>
    statSync(new URL(`${skillId}/SKILL.md`, roots[group]), { throwIfNoEntry: false })?.isFile(),
  )
  if (groups.length > 1) {
    throw new AgentSkillError('SKILL_INVALID', `duplicate skill id: ${skillId}`)
  }
  const [group] = groups
  const plugin = plugins.find((candidate) => candidate.id === skillId)
  if (plugin && (!group || (group === 'creative' && plugin.group === 'creative'))) {
    try {
      return readPluginSkill(plugin)
    } catch (error) {
      if (!group) throw error
      console.warn(`[agent] installed skill skipped: ${skillId}: ${error instanceof Error ? error.message : 'invalid package'}`)
    }
  }
  if (!group) throw new AgentSkillError('SKILL_NOT_FOUND', `skill not found: ${skillId}`)
  return readPackageAt(skillId, group, new URL(`${skillId}/`, roots[group]))
}

function readPackageAt(skillId: string, group: AgentSkillGroup, root: URL): AgentSkillPackage {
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
      group,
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

function readPluginSkill(plugin: AgentPluginSkill): AgentSkillPackage {
  const skill = readPackageAt(plugin.id, plugin.group, plugin.root)
  if (skill.version !== plugin.version) {
    throw new AgentSkillError('SKILL_INVALID', `unexpected installed skill version: ${plugin.id}`)
  }
  return { ...skill, plugin }
}

export function validateAgentPluginSkill(plugin: AgentPluginSkill): void {
  const skill = readPluginSkill(plugin)
  for (const reference of skill.references) {
    if (!lstatSync(new URL(reference, skill.root), { throwIfNoEntry: false })?.isFile()) {
      throw new AgentSkillError('SKILL_DOCUMENT_UNAVAILABLE', `missing plugin reference: ${plugin.id}/${reference}`)
    }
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
  creativeSkills?: AgentCreativeSkillPaths,
  plugins: readonly AgentPluginSkill[] = [],
): AgentSkillSummary[] {
  const roots = skillRoots(skillsDir, creativeSkills)
  const ids = new Set(plugins.map(({ id }) => id))
  for (const group of SKILL_GROUPS) {
    const root = roots[group]
    if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) continue
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory()) ids.add(entry.name)
    }
  }
  const skills: AgentSkillSummary[] = []
  for (const skillId of ids) {
    try {
      const { id, group, description, version } = readPackage(skillId, roots, plugins)
      warnChineseSkillFallback(locale, id, 'SKILL.md')
      skills.push({ id, group, description, version })
    } catch (error) {
      console.warn(`[agent] skill package skipped: ${skillId}: ${error instanceof Error ? error.message : 'invalid package'}`)
    }
  }
  return skills.sort((a, b) => a.id.localeCompare(b.id))
}

export function loadAgentSkillDocument(
  skillId: string,
  path: string = 'SKILL.md',
  skillsDir: URL = defaultAgentSkillsDir(),
  locale: AgentLocale = 'zh-CN',
  creativeSkills?: AgentCreativeSkillPaths,
  plugins: readonly AgentPluginSkill[] = [],
): AgentSkillDocument {
  const selected = readPackage(skillId, skillRoots(skillsDir, creativeSkills), plugins)
  const override = selected.group === 'creative' && creativeSkills?.editableDir
    && (!selected.plugin || selected.plugin.preferEditable)
    ? readEditableSkill(skillId, creativeSkills.editableDir)
    : undefined
  const skill = override ?? selected
  if (path === 'SKILL.md') {
    warnChineseSkillFallback(locale, skill.id, path)
    return { skillId: skill.id, description: skill.description, version: skill.version, path, content: skill.body, references: skill.references }
  }
  if (!SKILL_REFERENCE.test(path) || !skill.references.includes(path)) {
    throw new AgentSkillError('SKILL_PATH_NOT_ALLOWED', `reference is not declared in SKILL.md: ${path}`)
  }
  try {
    if ((override || skill.plugin) && (!lstatSync(new URL('references', skill.root)).isDirectory()
      || !lstatSync(new URL(path, skill.root)).isFile())) {
      throw new Error('skill references must be regular Markdown files')
    }
    const content = readFileSync(new URL(path, skill.root), 'utf8').trim()
    warnChineseSkillFallback(locale, skill.id, path)
    return { skillId: skill.id, description: skill.description, version: skill.version, path, content, references: skill.references }
  } catch {
    throw new AgentSkillError('SKILL_DOCUMENT_UNAVAILABLE', `skill document unavailable: ${skillId}/${path}`)
  }
}

function readEditableSkill(skillId: string, editableDir: URL): AgentSkillPackage | undefined {
  try {
    const root = new URL(`${skillId}/`, editableDir)
    if (!lstatSync(resolve(fileURLToPath(editableDir)), { throwIfNoEntry: false })?.isDirectory()
      || !lstatSync(new URL(`${skillId}`, editableDir), { throwIfNoEntry: false })?.isDirectory()
      || !lstatSync(new URL('SKILL.md', root)).isFile()) return undefined
    return readPackageAt(skillId, 'creative', root)
  } catch (error) {
    console.warn(`[agent] editable skill skipped: ${skillId}: ${error instanceof Error ? error.message : 'invalid package'}`)
    return undefined
  }
}
