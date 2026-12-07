import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildAgentSystemPrompt } from '@dreamloom/agent-runtime/agent/prompt'
import { discoverAgentSkills, loadAgentSkillDocument } from '@dreamloom/agent-runtime/agent/skills'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { syncCreativeSkills } from '../src/creative-skills.js'

let workDir: string
let templatesDir: string
let editableDir: string

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'dreamhorse-creative-skill-'))
  templatesDir = join(workDir, 'resources', 'agent', 'creative-skill-templates')
  editableDir = join(workDir, 'home', '.horse', 'skills')
})

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true })
})

async function writeSkill(root: string, id: string, body: string, version = '1.0.0') {
  const packageDir = join(root, id)
  await mkdir(join(packageDir, 'references'), { recursive: true })
  await writeFile(join(packageDir, 'SKILL.md'),
    `---\nname: ${id}\ndescription: ${body}\nmetadata:\n  version: "${version}"\n---\n\n${body}\n\n[Guide](references/guide.md)\n`)
  await writeFile(join(packageDir, 'references', 'guide.md'), body + ' reference')
}

test('installs and updates clean templates while retaining edited and unmanaged packages', async () => {
  await writeSkill(templatesDir, 'storyboard-craft', 'Draft one')
  await writeSkill(templatesDir, 'screenwriting', 'Original local template')
  await writeSkill(editableDir, 'character-design', 'Existing user folder')
  await syncCreativeSkills(templatesDir, editableDir)
  const clean = join(editableDir, 'storyboard-craft', 'references', 'guide.md')
  const edited = join(editableDir, 'screenwriting', 'references', 'guide.md')
  expect(await readFile(clean, 'utf8')).toBe('Draft one reference')
  await writeFile(edited, 'User notes')

  await writeSkill(templatesDir, 'storyboard-craft', 'Draft two', '1.1.0')
  await writeSkill(templatesDir, 'screenwriting', 'Updated default', '1.1.0')
  await writeSkill(templatesDir, 'character-design', 'New default')
  await syncCreativeSkills(templatesDir, editableDir)
  expect(await readFile(clean, 'utf8')).toBe('Draft two reference')
  expect(await readFile(edited, 'utf8')).toBe('User notes')
  expect(await readFile(join(editableDir, 'screenwriting', 'SKILL.md'), 'utf8')).toContain('Original local template')
  expect(await readFile(join(editableDir, 'character-design', 'SKILL.md'), 'utf8')).toContain('Existing user folder')

  await writeSkill(templatesDir, 'storyboard-craft', 'Draft one')
  await syncCreativeSkills(templatesDir, editableDir)
  expect(await readFile(clean, 'utf8')).toBe('Draft one reference')
  expect(await readFile(edited, 'utf8')).toBe('User notes')
})

test('uses local content only for shipped creative skills and keeps the system catalog trusted', async () => {
  const bundled = join(workDir, 'resources', 'agent', 'skills')
  await writeSkill(join(bundled, 'system'), 'storyboarding', 'System marker')
  const guides = join(bundled, 'system', 'system-operation', 'references')
  await mkdir(guides, { recursive: true })
  await writeFile(join(guides, 'operations.md'), 'Trusted operation guide')
  await writeSkill(templatesDir, 'storyboard-craft', 'Bundled catalog description')
  await syncCreativeSkills(templatesDir, editableDir)
  await writeSkill(editableDir, 'storyboard-craft', 'LOCAL_EDIT_MARKER')
  await writeSkill(editableDir, 'storyboarding', 'LOCAL_SYSTEM_SHADOW')
  await writeSkill(join(workDir, 'home', '.agents', 'skills'), 'screenwriting', 'SHARED_MARKER')

  const skillsDir = pathToFileURL(bundled + '/')
  const creativeSkills = {
    bundledDir: pathToFileURL(templatesDir + '/'),
    editableDir: pathToFileURL(editableDir + '/'),
  }
  expect(discoverAgentSkills(skillsDir, 'zh-CN', creativeSkills).map(({ id }) => id))
    .toEqual(['storyboard-craft', 'storyboarding'])
  const prompt = buildAgentSystemPrompt(skillsDir, 'zh-CN', undefined, creativeSkills)
  expect(prompt).toContain('Trusted operation guide')
  expect(prompt).toContain('Bundled catalog description')
  expect(prompt).not.toMatch(/LOCAL_EDIT_MARKER|LOCAL_SYSTEM_SHADOW|SHARED_MARKER/)
  expect(loadAgentSkillDocument('storyboarding', 'SKILL.md', skillsDir, 'zh-CN', creativeSkills).content)
    .toContain('System marker')
  expect(loadAgentSkillDocument('storyboard-craft', 'references/guide.md', skillsDir, 'zh-CN', creativeSkills).content)
    .toBe('LOCAL_EDIT_MARKER reference')

  await rm(join(editableDir, 'storyboard-craft'), { recursive: true })
  expect(loadAgentSkillDocument('storyboard-craft', 'SKILL.md', skillsDir, 'zh-CN', creativeSkills).content)
    .toContain('Bundled catalog description')
})
