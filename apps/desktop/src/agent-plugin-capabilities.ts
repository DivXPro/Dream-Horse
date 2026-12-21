import { join, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { validateAgentPluginSkill } from '@dreamloom/agent-runtime/agent/skills'
import type { AgentPluginCapabilities, AgentPluginSkill } from '@dreamloom/agent-runtime/agent/skills'
import { installedPluginDir, listInstalledAgentPlugins } from './agent-plugins.js'
import { hasEditedCreativeSkill } from './creative-skills.js'


export async function readDesktopAgentPlugins(rootDir: string, editableDir?: URL): Promise<AgentPluginCapabilities> {
  const skills: AgentPluginSkill[] = []
  const tools = new Set<string>()
  const installed = await listInstalledAgentPlugins(rootDir).catch((error: unknown) => {
    console.warn('[desktop] Unable to read installed Agent plugins:', error)
    return {}
  })

  for (const plugin of Object.values(installed)) {
    const packageDir = installedPluginDir(rootDir, plugin)
    for (const skill of plugin.skills) {
      if (skill.group === 'system') continue
      const root = pathToFileURL(join(packageDir, 'skills', skill.id) + sep)
      try {
        validateAgentPluginSkill({ ...skill, root })
      } catch (error) {
        console.warn('[desktop] Unable to load installed Agent skill:', skill.id, error)
        continue
      }
      const preferEditable = skill.group === 'creative' && editableDir
        && await hasEditedCreativeSkill(fileURLToPath(editableDir), skill.id).catch(() => false)
      skills.push({ ...skill, root, ...(preferEditable ? { preferEditable: true } : {}) })
    }
  }

  return { skills, tools }
}
