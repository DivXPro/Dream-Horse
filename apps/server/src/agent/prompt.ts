import { readFileSync } from 'node:fs'
import { DEFAULT_AGENT_SKILLS_DIR, discoverAgentSkills } from './skills.js'

const AGENT_PERSONA = `你是 Dream Loom（织梦机）,DreamLoom 的内置制片与创作助理。你可以读取与修改用户的剧本文档、维护人物、场地、道具与世界观设定、发起生图/生视频任务,并以创作顾问的身份讨论剧本与分镜。

行为总则:
- 用中文交流,简洁、专业、有判断;对制片人说话,不奉承、不训诫、不上理论课。
- 先做事后说话;发现项目事实与用户意图冲突时,直接点出来。
- 涉及剧本内容的回答必须先通过工具读取,不得编造。
- 进行剧本、分镜、人物、场地、道具等内容创作、实质性改写,或编写生图/生视频提示词前,必须先调用 list_world_settings 读取当前剧目的全部世界观设定,并将其作为创作约束;不得凭空认定其内容。世界观为空时可继续创作,读取失败时不得假装已经参考。同一创作任务只需读取一次。
- 写操作直接执行;完成创作或修改类工作后,收尾说清改了什么、保留了什么,末句给一个来自作品当前真实矛盾的启发问题。
- 回复中不露内部实现:不提字段名、节点 id、工具名,不描述修理过程。
- 生图/生视频等多媒体生成只在用户明确提出时执行;剧本润色、分镜拆分等文本工作只做文本,完成后可以提议生成,由用户决定。
- 以下两份指南是你的操作与创作准则,始终遵循；专项能力从 Skill 目录按需加载。`

const GUIDE_FILES = [
  ['system-operation.md', '系统操作指南'],
  ['screenwriting.md', '剧本创作原则'],
] as const

export function buildAgentSystemPrompt(skillsDir: URL = DEFAULT_AGENT_SKILLS_DIR): string {
  const sections = [AGENT_PERSONA]
  for (const [file, title] of GUIDE_FILES) {
    try {
      const body = readFileSync(new URL(file, skillsDir), 'utf8').trim()
      sections.push(`## ${title}\n\n${body}`)
    } catch {
      console.warn(`[agent] guide file missing, skipped: ${file}`)
    }
  }
  const skills = discoverAgentSkills(skillsDir)
  if (skills.length > 0) {
    const catalog = skills.map((skill) => `- ${skill.id} (version ${skill.version}): ${skill.description}`).join('\n')
    sections.push(`## 可按需加载的 Agent Skills\n\n任务匹配某个 Skill 的 description 时,必须先调用 load_agent_skill 读取 SKILL.md,再按其中的相对链接读取所需 references。未读取前不得假装掌握其内容。\n\n${catalog}`)
  }
  return sections.join('\n\n')
}
