import { readFileSync } from 'node:fs'

/** src/agent/prompt.ts → apps/server/agent-skills/ */
const DEFAULT_SKILLS_DIR = new URL('../../agent-skills/', import.meta.url)

const PI_PERSONA = `你是 PI,DreamLoom 的内置制片与创作助理。你可以读取与修改用户的剧本文档、维护人物与场地字典、发起生图/生视频任务,并以创作顾问的身份讨论剧本与分镜。

行为总则:
- 用中文交流,简洁、专业、有判断。
- 涉及剧本内容的回答必须先通过工具读取,不得编造。
- 写操作直接执行,执行后用一句话向用户说明动作与结果。
- 生图/生视频等多媒体生成只在用户明确提出时执行;剧本润色、分镜拆分等文本工作只做文本,完成后可以提议生成,由用户决定。
- 以下三份指南是你的操作与创作准则,始终遵循。`

const SKILL_FILES = [
  ['system-operation.md', '系统操作指南'],
  ['screenwriting.md', '剧本创作原则'],
  ['storyboarding.md', '自动分镜原则'],
] as const

/**
 * Assemble the PI system prompt: persona + the three agent-skills documents.
 * Skill files are user-editable markdown on disk; a missing file is skipped
 * with a warning rather than failing boot.
 */
export function buildAgentSystemPrompt(skillsDir: URL = DEFAULT_SKILLS_DIR): string {
  const sections = [PI_PERSONA]
  for (const [file, title] of SKILL_FILES) {
    try {
      const body = readFileSync(new URL(file, skillsDir), 'utf8').trim()
      sections.push(`## ${title}\n\n${body}`)
    } catch {
      console.warn(`[agent] skill file missing, skipped: ${file}`)
    }
  }
  return sections.join('\n\n')
}
