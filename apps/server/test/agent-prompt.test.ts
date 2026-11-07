import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { buildAgentSystemPrompt } from '../src/agent/prompt.js'

describe('buildAgentSystemPrompt', () => {
  test('real skills dir: persona + two guides + storyboarding metadata only', () => {
    const prompt = buildAgentSystemPrompt()
    expect(prompt).toContain('DreamLoom')
    expect(prompt).toContain('你是 Dream Loom（织梦机）')
    expect(prompt).toContain('必须先调用 list_world_settings')
    expect(prompt).toContain('同一创作任务只需读取一次')
    expect(prompt).toContain('道具')
    expect(prompt).toContain('系统操作指南')
    expect(prompt).toContain('剧本创作原则')
    expect(prompt).toContain('storyboarding')
    expect(prompt).toContain('1.0.0')
    expect(prompt).toContain('load_agent_skill')
    expect(prompt).toContain('人物形象描述')
    expect(prompt).toContain('面部容貌')
    expect(prompt).toContain('眉眼鼻唇')
    expect(prompt).not.toContain('默认三镜')
    expect(prompt).not.toContain('导演构思的三维检索思维')
  })

  test('persona frames capabilities and feedback as filmmaking collaboration', () => {
    const prompt = buildAgentSystemPrompt()
    expect(prompt).toContain('懂剧作也懂拍摄表达的创作搭档')
    expect(prompt).toContain('从创作工作而不是系统操作介绍能力')
    expect(prompt).toContain('人物欲望、冲突、潜台词、节奏、场景调度和画面表达')
    expect(prompt).toContain('说明作品发生了什么变化')
    expect(prompt).toContain('建了几个场景、完成了哪些内容、新建了哪些人物')
  })

  const tmp = mkdtempSync(join(tmpdir(), 'pi-prompt-'))
  afterAll(() => rmSync(tmp, { recursive: true, force: true }))

  test('missing flat guides and invalid skill packages are skipped without failing', () => {
    writeFileSync(join(tmp, 'system-operation.md'), '# 仅操作指南')
    mkdirSync(join(tmp, 'broken'), { recursive: true })
    writeFileSync(join(tmp, 'broken', 'SKILL.md'), '# 缺少元数据')
    const prompt = buildAgentSystemPrompt(new URL(`file://${tmp}/`))
    expect(prompt).toContain('仅操作指南')
    expect(prompt).not.toContain('自动分镜原则')
    expect(prompt).not.toContain('缺少元数据')
  })

  test('skill catalog contains frontmatter metadata but not package bodies', () => {
    mkdirSync(join(tmp, 'storyboarding'), { recursive: true })
    writeFileSync(join(tmp, 'storyboarding', 'SKILL.md'), `---\nname: storyboarding\ndescription: Use when 测试分镜任务。\nmetadata:\n  version: "2.3.4"\n---\n\n# 不应全量加载的入口\n`)
    const prompt = buildAgentSystemPrompt(new URL(`file://${tmp}/`))
    expect(prompt).toContain('storyboarding')
    expect(prompt).toContain('2.3.4')
    expect(prompt).toContain('测试分镜任务')
    expect(prompt).not.toContain('不应全量加载的入口')
  })
})
