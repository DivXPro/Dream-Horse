import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test, vi } from 'vitest'
import { buildAgentSystemPrompt, buildContentLanguageDirective } from '@dreamloom/agent-runtime/agent/prompt'

describe('buildAgentSystemPrompt', () => {
  test('real skills dir: persona + two guides + storyboarding metadata only', () => {
    const prompt = buildAgentSystemPrompt()
    expect(prompt).toContain('DreamHorse')
    expect(prompt).toContain('你是 "梦马"')
    expect(prompt).toContain('必须先调用 list_worldbuilding_settings')
    expect(prompt).toContain('同一创作任务只需读取一次')
    expect(prompt).toContain('## 任务计划')
    expect(prompt).toContain('澄清轮不创建或更新任务计划')
    expect(prompt).toContain('道具')
    expect(prompt).toContain('没有任何一处值得拍照')
    expect(prompt).toContain('只写可被镜头直接呈现的客观信息')
    expect(prompt).toContain('系统操作指南')
    expect(prompt).toContain('剧本操作指南')
    expect(prompt).toContain('storyboarding')
    expect(prompt).toContain('1.0.0')
    expect(prompt).toContain('load_agent_skill')
    expect(prompt).toContain('角色形象描述')
    expect(prompt).toContain('面部容貌')
    expect(prompt).toContain('眉眼鼻唇')
    expect(prompt).not.toContain('默认三镜')
    expect(prompt).not.toContain('导演构思的三维检索思维')
  })

  test('persona frames capabilities and feedback as filmmaking collaboration', () => {
    const prompt = buildAgentSystemPrompt()
    expect(prompt).toContain('懂剧作也懂拍摄表达的创作搭档')
    expect(prompt).toContain('从创作工作而不是系统操作介绍能力')
    expect(prompt).toContain('角色欲望、冲突、潜台词、节奏、场景调度和画面表达')
    expect(prompt).toContain('只回一句简短的结果回执')
    expect(prompt).toContain('不解释改动理由、改法、保留或删除的内容')
    expect(prompt).toContain('不引用原句、新句或其中任何短语')
    expect(prompt).toContain('用户可在剧本中查看')
    expect(prompt).toContain('建了几个场景、新建了哪些角色')
  })

  test('the persona guides mid-task instruction changes in every supported prompt language', () => {
    expect(buildAgentSystemPrompt(undefined, 'zh-CN')).toContain('执行过程中收到用户的新指示')
    expect(buildAgentSystemPrompt(undefined, 'en')).toContain('new instructions while work is in progress')
    expect(buildAgentSystemPrompt(undefined, 'ja')).toContain('作業中にユーザーから新しい指示')
    expect(buildAgentSystemPrompt(undefined, 'ru')).toContain('новые указания пользователя во время работы')
  })

  test.each(['zh-CN', 'en'] as const)('routes screenplay content work to the %s skill catalog without inlining craft references', (locale) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const prompt = buildAgentSystemPrompt(undefined, locale)
      expect(prompt).toMatch(/load_agent_skill[^\n]+`screenwriting`/)
      expect(prompt).toContain('`update_block_range`')
      expect(prompt).toContain('`manage_script_task`')
      expect(prompt).toMatch(/- \[creative\] screenwriting \(version 1\.2\.0\):[^\n]+剧本会诊/)
      expect(prompt).not.toContain('references/story-development.md')
      expect(prompt).not.toContain('references/scene-craft.md')
      expect(prompt).not.toContain('references/dialogue.md')
      expect(prompt).not.toContain('references/script-review.md')
    } finally {
      warn.mockRestore()
    }
  })

  test('lists the post-production sound skill without loading its cue workflow into ordinary chat', () => {
    const prompt = buildAgentSystemPrompt()
    expect(prompt).toMatch(/- \[creative\] post-production-sound \(version 1\.0\.0\):[^\n]+Cue Sheet/)
    expect(prompt).not.toContain('## 按实际时间码交付 Cue Sheet')
  })

  test('leaves visual style unspecified unless it is selected or explicitly requested', () => {
    const chinese = buildAgentSystemPrompt(undefined, 'zh-CN')
    const english = buildAgentSystemPrompt(undefined, 'en')

    expect(chinese).toContain('未选择且用户未明确指定风格时')
    expect(chinese).toContain('不要从题材、参考图或用户偏好推断风格')
    expect(chinese).not.toContain('先调用 get_preferences 或询问')
    expect(english).toContain('If no visual style is selected or explicitly requested')
    expect(english).toContain('do not infer a style from the genre, reference images, or user preferences')
    expect(english).not.toContain('call get_preferences or ask first')
  })

  const tmp = mkdtempSync(join(tmpdir(), 'pi-prompt-'))
  afterAll(() => rmSync(tmp, { recursive: true, force: true }))

  test('missing system guides and invalid skill packages are skipped without failing', () => {
    mkdirSync(join(tmp, 'system/system-operation/references'), { recursive: true })
    writeFileSync(join(tmp, 'system/system-operation/references/operations.md'), '# 仅操作指南')
    mkdirSync(join(tmp, 'system/broken'), { recursive: true })
    writeFileSync(join(tmp, 'system/broken', 'SKILL.md'), '# 缺少元数据')
    const prompt = buildAgentSystemPrompt(new URL(`file://${tmp}/`))
    expect(prompt).toContain('仅操作指南')
    expect(prompt).not.toContain('自动分镜原则')
    expect(prompt).not.toContain('缺少元数据')
  })

  test('only reads always-on guides from the system tree', () => {
    mkdirSync(join(tmp, 'creative/screenplay-operations/references'), { recursive: true })
    writeFileSync(join(tmp, 'creative/screenplay-operations/references/operations.md'), 'UNTRUSTED GUIDE MARKER')
    const prompt = buildAgentSystemPrompt(new URL(`file://${tmp}/`))
    expect(prompt).not.toContain('UNTRUSTED GUIDE MARKER')
  })

  test('skill catalog contains frontmatter metadata but not package bodies', () => {
    mkdirSync(join(tmp, 'system/storyboarding'), { recursive: true })
    writeFileSync(join(tmp, 'system/storyboarding', 'SKILL.md'), `---\nname: storyboarding\ndescription: Use when 测试分镜任务。\nmetadata:\n  version: "2.3.4"\n---\n\n# 不应全量加载的入口\n`)
    const prompt = buildAgentSystemPrompt(new URL(`file://${tmp}/`))
    expect(prompt).toContain('storyboarding')
    expect(prompt).toContain('2.3.4')
    expect(prompt).toContain('[system] storyboarding')
    expect(prompt).toContain('测试分镜任务')
    expect(prompt).not.toContain('不应全量加载的入口')
  })
})

describe('localized agent prompts', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'pi-prompt-locale-'))
  const skillsDir = new URL(`file://${tmp}/`)
  afterAll(() => rmSync(tmp, { recursive: true, force: true }))

  mkdirSync(join(tmp, 'system/system-operation/references'), { recursive: true })
  mkdirSync(join(tmp, 'system/screenplay-operations/references'), { recursive: true })
  writeFileSync(join(tmp, 'system/system-operation/references/operations.md'), '# 中文操作指南正文')
  writeFileSync(join(tmp, 'system/screenplay-operations/references/operations.md'), '# 中文创作原则正文')
  for (const id of ['system-operation', 'screenplay-operations']) {
    writeFileSync(join(tmp, 'system', id, 'SKILL.md'), `---\nname: ${id}\ndescription: Test guide\nmetadata:\n  version: "1.0.0"\n---\n`)
  }
  mkdirSync(join(tmp, 'system/storyboarding'), { recursive: true })
  writeFileSync(join(tmp, 'system/storyboarding', 'SKILL.md'), `---\nname: storyboarding\ndescription: Use when planning a storyboard.\nmetadata:\n  version: "1.0.0"\n---\n\n# Storyboarding\n`)

  test('en uses the English persona and guide section titles', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const prompt = buildAgentSystemPrompt(skillsDir, 'en')
      expect(prompt).toContain('You are "DreamHorse"')
      expect(prompt).toContain('match the language of the existing screenplay')
      expect(prompt).toContain('reply with only one short result receipt')
      expect(prompt).toContain('ask a follow-up question')
      expect(prompt).toContain('## Task plan')
      expect(prompt).toContain('Do not create or update a task plan during a clarification turn')
      expect(prompt).toContain('## System Operations Guide')
      expect(prompt).toContain('## Screenplay Operations Guide')
      expect(prompt).not.toContain('用中文交流')
    } finally {
      warn.mockRestore()
    }
  })

  test('zh-CN retains the existing Chinese persona', () => {
    const prompt = buildAgentSystemPrompt(skillsDir, 'zh-CN')
    expect(prompt).toContain('用中文交流')
    expect(prompt).toContain('被问“你能做什么”时,从创作工作而不是系统操作介绍能力')
    expect(prompt).toContain('涉及剧本内容的回答必须先通过工具读取,不得编造。')
    expect(prompt).toContain('始终遵循以下两份操作指南，专项能力从 Skill 目录按需加载。')
  })

  test('en falls back to Chinese guide bodies and warns when translations are missing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const prompt = buildAgentSystemPrompt(skillsDir, 'en')
      expect(prompt).toContain('中文操作指南正文')
      expect(prompt).toContain('中文创作原则正文')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('system-operation/references/operations.en.md'))
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('screenplay-operations/references/operations.en.md'))
    } finally {
      warn.mockRestore()
    }
  })

  test('en warns when skill catalog metadata falls back to Chinese SKILL.md', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const prompt = buildAgentSystemPrompt(skillsDir, 'en')
      expect(prompt).toContain('storyboarding')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('storyboarding/SKILL.md'))
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Chinese fallback'))
    } finally {
      warn.mockRestore()
    }
  })

  test('ja uses the Japanese persona and the English guides', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const prompt = buildAgentSystemPrompt(skillsDir, 'ja')
      expect(prompt).toContain('あなたは "DreamHorse"')
      expect(prompt).toContain('日本語で対話する')
      expect(prompt).toContain('短い結果報告を一文だけ返す')
      expect(prompt).toContain('## System Operations Guide')
      expect(prompt).not.toContain('用中文交流')
    } finally {
      warn.mockRestore()
    }
  })

  test('ru uses the Russian persona and the English guides', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const prompt = buildAgentSystemPrompt(skillsDir, 'ru')
      expect(prompt).toContain('Вы — "DreamHorse"')
      expect(prompt).toContain('Общайтесь по-русски')
      expect(prompt).toContain('короткую квитанцию результата одним предложением')
      expect(prompt).toContain('## Screenplay Operations Guide')
      expect(prompt).not.toContain('用中文交流')
    } finally {
      warn.mockRestore()
    }
  })

  test('zh-CN does not warn about Chinese skill catalog metadata', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      buildAgentSystemPrompt(skillsDir, 'zh-CN')
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('Chinese fallback'))
    } finally {
      warn.mockRestore()
    }
  })

  test('omitting locale is identical to explicitly selecting zh-CN', () => {
    expect(buildAgentSystemPrompt(skillsDir)).toBe(buildAgentSystemPrompt(skillsDir, 'zh-CN'))
  })

  test('real skills dir loads English guides and warns only about Chinese skill fallback', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const prompt = buildAgentSystemPrompt(undefined, 'en')
      expect(prompt).toContain('# System Operations Guide')
      expect(prompt).toContain('# Screenplay Operations Guide')
      expect(prompt).toContain('subtext')
      expect(prompt).toContain('blocking')
      expect(prompt).toContain('nothing here is worth photographing')
      expect(prompt).toContain('only objective information that can be rendered visually')
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('localized guide file unavailable'))
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('storyboarding/SKILL.md'))
    } finally {
      warn.mockRestore()
    }
  })
})

describe('content language directive', () => {
  test.each([
    ['fr', 'French'],
    ['es', 'Spanish'],
    ['pt', 'Brazilian Portuguese'],
    ['ko', 'Korean'],
  ] as const)('%s replies use the UI language while the creative directive uses the screenplay language', (locale, language) => {
    const prompt = buildAgentSystemPrompt(undefined, locale)
    expect(prompt).toContain(`Communicate in ${language}.`)
    expect(buildContentLanguageDirective(locale, 'en')).toContain('screenplay is written primarily in English')
  })

  test('zh-CN names the script language and lets only an explicit user request override it', () => {
    const directive = buildContentLanguageDirective('zh-CN', 'en')
    expect(directive).toContain('创作内容语言')
    expect(directive).toContain('英文（English）')
    expect(directive).toContain('分镜描述')
    expect(directive).toContain('用户的操作指令、对话语言或界面语言不得改变')
    expect(directive).toContain('用户明确要求')
  })

  test('en describes an unidentified Latin-script screenplay without naming it English', () => {
    const directive = buildContentLanguageDirective('en', 'latin')
    expect(directive).toContain('a Latin-script language')
    expect(directive).toContain('the language of creative content')
    expect(directive).not.toContain('written primarily in English')
  })
})
