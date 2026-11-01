import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { AgentSkillError, DEFAULT_AGENT_SKILLS_DIR, loadAgentSkillDocument } from '../skills.js'

export function skillTools(skillsDir: URL = DEFAULT_AGENT_SKILLS_DIR): Record<string, Tool> {
  return {
    load_agent_skill: tool({
      description: '按需读取内置 Agent Skill。任务匹配系统目录中的 Skill 时必须加载对应 skillId；省略 path 读取 SKILL.md，再按其中的相对链接读取 references/*.md。',
      inputSchema: z.object({ skillId: z.string(), path: z.string().optional() }),
      execute: async ({ skillId, path }) => {
        try {
          return loadAgentSkillDocument(skillId, path, skillsDir)
        } catch (error) {
          if (error instanceof AgentSkillError) return { error: { code: error.code, message: error.message } }
          throw error
        }
      },
    }),
  }
}
