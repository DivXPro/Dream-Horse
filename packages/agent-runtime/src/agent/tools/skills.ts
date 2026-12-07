import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { AgentSkillError, defaultAgentSkillsDir, loadAgentSkillDocument } from '../skills.js'
import type { AgentCreativeSkillPaths, AgentPluginSkill } from '../skills.js'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'

const DESCRIPTIONS: LocalizedText = {
  'zh-CN':
    '按需读取 Agent 目录中的 Skill。任务匹配目录中的系统 Skill 时必须加载对应 skillId。省略 path 读取 SKILL.md，再按其中的相对链接读取 references/*.md。',
  en: 'Load a Skill from the Agent skill catalog. When the task matches a system Skill in the catalog, load its skillId. Omit path to read SKILL.md, then follow its relative links to read references/*.md.',
}

export function skillTools(
  skillsDir: URL = defaultAgentSkillsDir(),
  locale: AgentLocale = 'zh-CN',
  creativeSkills?: AgentCreativeSkillPaths,
  plugins?: readonly AgentPluginSkill[],
): Record<string, Tool> {
  return {
    load_agent_skill: tool({
      description: pick(DESCRIPTIONS, locale),
      inputSchema: z.object({ skillId: z.string(), path: z.string().optional() }),
      execute: async ({ skillId, path }) => {
        try {
          return loadAgentSkillDocument(skillId, path, skillsDir, locale, creativeSkills, plugins)
        } catch (error) {
          if (error instanceof AgentSkillError) return { error: { code: error.code, message: error.message } }
          throw error
        }
      },
    }),
  }
}
