import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { buildAgentTools } from '@dreamloom/agent-runtime/agent/tools/registry'
import type { AgentToolContext } from '@dreamloom/agent-runtime/agent/tools/registry'
import { defaultAgentSkillsDir, discoverAgentSkills } from '@dreamloom/agent-runtime/agent/skills'
import { cameraAgentInputs } from '@dreamloom/script-core'
import { unusedAgentApi } from './fixtures/unused-agent-api.js'

const toolOptions = { toolCallId: 'skill-test', messages: [], context: {} }

type SkillResult = {
  skillId?: string
  version?: string
  path?: string
  content?: string
  references?: string[]
  error?: { code: string; message: string }
}

function toolsFor(skillsDir?: URL, locale: AgentToolContext['locale'] = 'zh-CN') {
  return buildAgentTools({
    agentApi: unusedAgentApi,
    listAssets: async () => [],
    locale,
    ...(skillsDir ? { agentSkillsDir: skillsDir } : {}),
  })
}

async function callSkillTool(
  skillsDir: URL,
  input: { skillId: string; path?: string },
  locale: AgentToolContext['locale'] = 'zh-CN',
): Promise<SkillResult> {
  const skill = toolsFor(skillsDir, locale)['load_agent_skill']
  expect(skill, 'load_agent_skill must be registered').toBeDefined()
  expect(skill?.execute, 'load_agent_skill must execute on the server').toBeTypeOf('function')
  return await skill!.execute!(input, toolOptions) as SkillResult
}

describe('load_agent_skill', () => {
  let tmp: string
  let skillsDir: URL

  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'pi-skills-'))
    skillsDir = new URL(`file://${tmp}/`)
    mkdirSync(join(tmp, 'system/storyboarding', 'references'), { recursive: true })
    writeFileSync(join(tmp, 'system/storyboarding', 'SKILL.md'), `---\nname: storyboarding\ndescription: Use when 测试分镜任务。\nmetadata:\n  version: "9.2.1"\n---\n\n# 测试入口\n\n[理论](references/theory.md)\n[缺失](references/missing.md)\n`)
    writeFileSync(join(tmp, 'system/storyboarding', 'references', 'theory.md'), '# 按需理论')
    writeFileSync(join(tmp, 'system/storyboarding', 'references', 'undeclared.md'), '# 不应开放')
    mkdirSync(join(tmp, 'creative/invalid'), { recursive: true })
    writeFileSync(join(tmp, 'creative/invalid', 'SKILL.md'), '# 无 frontmatter')
  })

  afterAll(() => rmSync(tmp, { recursive: true, force: true }))

  test('loads SKILL.md with its package version', async () => {
    const result = await callSkillTool(skillsDir, { skillId: 'storyboarding' })
    expect(result).toMatchObject({ skillId: 'storyboarding', version: '9.2.1', path: 'SKILL.md' })
    expect(result.content).toContain('测试入口')
    expect(result.content).not.toContain('name: storyboarding')
  })

  test('discovers and loads the bundled interactive film skill', async () => {
    const realDir = defaultAgentSkillsDir()
    const skillId = 'interactive-film'
    const references = {
      'references/choice-design.md': '# 分支设计',
      'references/path-continuity.md': '# 路径连续性',
    }
    expect(discoverAgentSkills(realDir)).toContainEqual({
      id: skillId, group: 'system', version: '1.5.0', description: expect.stringContaining('跨画布跳转'),
    })
    const result = await callSkillTool(realDir, { skillId })
    expect(result).toMatchObject({ skillId, path: 'SKILL.md', version: '1.5.0', references: [] })
    expect(result.content).toContain('read_interactive_flow')
    expect(result.content).toContain('interactive-story-design')
    expect(result.content).toContain('prepare_interactive_trial({ ref })')
    expect(result.content).toContain('set_interactive_entry({ ref })')
    expect(result.content).toContain('get_interaction_component_guide({ id, version })')
    expect(result.content).toContain('set_interactive_result_target({ ref, result, target })')
    for (const [path, heading] of Object.entries(references)) {
      const reference = await callSkillTool(realDir, { skillId: 'interactive-story-design', path })
      expect(reference).toMatchObject({ skillId: 'interactive-story-design', path, content: expect.stringContaining(heading) })
    }
  })

  test('routes screenwriting to standalone craft references, including script review', async () => {
    const realDir = defaultAgentSkillsDir()
    const skillId = 'screenwriting'
    const references = {
      'references/story-development.md': '分集大纲',
      'references/scene-craft.md': '场景转折',
      'references/dialogue.md': '潜台词',
      'references/script-review.md': '# 剧本会诊',
    }
    const main = await callSkillTool(realDir, { skillId })
    expect(main).toMatchObject({ skillId, version: '1.2.0', path: 'SKILL.md', references: Object.keys(references) })
    expect(main.content).toContain('# 影视剧本写作')
    expect(main.content).not.toMatch(/list_worldbuilding_settings|update_block_range|manage_script_task/)
    expect(readdirSync(new URL('creative/screenwriting/references/', realDir)).sort()).toEqual(
      Object.keys(references).map((path) => path.slice('references/'.length)).sort(),
    )
    expect(discoverAgentSkills(realDir)).toContainEqual({
      id: skillId, group: 'creative', version: '1.2.0', description: expect.stringContaining('剧本会诊'),
    })
    for (const [path, topic] of Object.entries(references)) {
      const reference = await callSkillTool(realDir, { skillId, path })
      expect(reference).toMatchObject({ skillId, path, content: expect.stringContaining(topic) })
      expect(reference.content).not.toContain('references/')
    }
  })

  test('loads a declared one-level reference on demand', async () => {
    const result = await callSkillTool(skillsDir, { skillId: 'storyboarding', path: 'references/theory.md' })
    expect(result).toMatchObject({ skillId: 'storyboarding', version: '9.2.1', path: 'references/theory.md' })
    expect(result.content).toBe('# 按需理论')
  })

  test('rejects undeclared files and traversal instead of reading them', async () => {
    const undeclared = await callSkillTool(skillsDir, { skillId: 'storyboarding', path: 'references/undeclared.md' })
    const traversal = await callSkillTool(skillsDir, { skillId: 'storyboarding', path: '../screenwriting.md' })
    expect(undeclared.error?.code).toBe('SKILL_PATH_NOT_ALLOWED')
    expect(traversal.error?.code).toBe('SKILL_PATH_NOT_ALLOWED')
  })

  test('reports missing documents and invalid or unknown packages explicitly', async () => {
    const missing = await callSkillTool(skillsDir, { skillId: 'storyboarding', path: 'references/missing.md' })
    const invalid = await callSkillTool(skillsDir, { skillId: 'invalid' })
    const unknown = await callSkillTool(skillsDir, { skillId: 'unknown' })
    expect(missing.error?.code).toBe('SKILL_DOCUMENT_UNAVAILABLE')
    expect(invalid.error?.code).toBe('SKILL_INVALID')
    expect(unknown.error?.code).toBe('SKILL_NOT_FOUND')
  })

  test('rejects duplicate IDs across system and creative directories', async () => {
    const duplicate = join(tmp, 'creative/storyboarding')
    mkdirSync(duplicate)
    try {
      writeFileSync(join(duplicate, 'SKILL.md'), readFileSync(join(tmp, 'system/storyboarding/SKILL.md')))
      const result = await callSkillTool(skillsDir, { skillId: 'storyboarding' })
      expect(result.error).toMatchObject({ code: 'SKILL_INVALID', message: 'duplicate skill id: storyboarding' })
      expect(discoverAgentSkills(skillsDir)).not.toContainEqual(expect.objectContaining({ id: 'storyboarding' }))
    } finally {
      rmSync(duplicate, { recursive: true })
    }
  })

  test('en warns when loading Chinese SKILL.md and reference fallbacks', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const main = await callSkillTool(skillsDir, { skillId: 'storyboarding' }, 'en')
      const reference = await callSkillTool(skillsDir, { skillId: 'storyboarding', path: 'references/theory.md' }, 'en')
      expect(main.content).toContain('测试入口')
      expect(reference.content).toBe('# 按需理论')
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('storyboarding/SKILL.md'))
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('storyboarding/references/theory.md'))
    } finally {
      warn.mockRestore()
    }
  })

  test('zh-CN loads Chinese skill documents without fallback warnings', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await callSkillTool(skillsDir, { skillId: 'storyboarding' }, 'zh-CN')
      await callSkillTool(skillsDir, { skillId: 'storyboarding', path: 'references/theory.md' }, 'zh-CN')
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  test('separates storyboard theory and continuity from system operations', async () => {
    const realDir = defaultAgentSkillsDir()
    const main = await callSkillTool(realDir, { skillId: 'storyboarding' })
    const craft = await callSkillTool(realDir, { skillId: 'storyboard-craft' })
    const theory = await callSkillTool(realDir, { skillId: 'storyboard-craft', path: 'references/theory.md' })
    const operations = await callSkillTool(realDir, { skillId: 'storyboarding', path: 'references/system-operation.md' })
    const continuity = await callSkillTool(realDir, { skillId: 'storyboard-craft', path: 'references/scene-continuity.md' })
    expect(main).toMatchObject({ skillId: 'storyboarding', path: 'SKILL.md' })
    expect(main.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(craft.content).toContain('references/theory.md')
    expect(main.content).toContain('storyboard-craft')
    expect(main.content).toContain('references/system-operation.md')
    expect(craft.content).toContain('同场景座次与多机位连续性')
    expect(craft.content).toContain('先核对基准全景，再核对一个反向机位')
    expect(theory.content).toContain('定情绪')
    expect(theory.content).toContain('30度规则')
    expect(theory.content).toContain('掌控方使用仰拍')
    expect(operations.content).toContain('get_shots_by_scene')
    expect(operations.content).toContain('durationMs')
    expect(operations.content).toContain('Rack Focus')
    expect(operations.content).toContain('在已有镜头之间插镜')
    expect(operations.content).toContain('禁止为腾位置改写')
    expect(operations.content).toContain('先定基准图')
    expect(operations.content).toContain('先验全景与反打再批量生图')
    expect(continuity.content).toContain('交代全场座次的基准图')
    expect(continuity.content).toContain('席位由近到远')
    expect(continuity.content).toContain('席位顺序 → 入画人数 → 人物朝向和视线 → 表情与光影')
    const movement = await callSkillTool(realDir, { skillId: 'storyboard-craft', path: 'references/camera-movement.md' })
    expect(main.content).toContain('红色运镜箭头')
    expect(craft.content).toContain('素描是调度草稿')
    expect(craft.content).toContain('面部只留朝向')
    expect(movement.content).toContain('落幅')
    expect(operations.content).toContain('红色运镜箭头')
    expect(craft.content).not.toContain('move_storyboard_shot')
    expect((await callSkillTool(realDir, { skillId: 'storyboard-craft', path: 'references/system-operation.md' })).error?.code).toBe('SKILL_PATH_NOT_ALLOWED')
  })

  test('exposes dialogue and performance references only under the production storyboard skill', async () => {
    const realDir = defaultAgentSkillsDir()
    const screenplay = await callSkillTool(realDir, { skillId: 'storyboarding' })
    const production = await callSkillTool(realDir, { skillId: 'production-storyboarding' })
    const craft = await callSkillTool(realDir, { skillId: 'production-shot-craft' })
    const craftEn = readFileSync(new URL('creative/production-shot-craft/SKILL.en.md', realDir), 'utf8')

    expect(screenplay.content).toContain('聊天')
    expect(production).toMatchObject({ version: '1.5.0' })
    expect(production.content).toContain('可择一作为拍摄起幅')
    expect(production.content).toContain('production-shot-craft')
    expect(production.content).toContain('拆分、合并')
    expect(craft.content).toContain('继承剧本分镜的运镜配置')
    expect(production.content).toContain('`framing`、`angle`、`movement`、`lens`')
    expect(craft.content).toContain('不得只继承画面内容而省略摄影方案')
    expect(craft.content).toContain('沿用场次座次与可见范围')
    expect(craft.content).toContain('从同一套场内布局推导构图')
    expect(craft.content).toContain('已有镜头图时的动态描绘')
    expect(craft.content).toContain('重点写画面在时间中如何变化')
    expect(craft.content).toContain('对白内容和说话语气与动作、表情同等重要')
    const productionOperations = await callSkillTool(realDir, {
      skillId: 'production-storyboarding',
      path: 'references/system-operation.md',
    })
    expect(productionOperations.content).toContain('展开为可执行的起幅、路径、速度和落幅')
    expect(productionOperations.content).toContain('座次、地标与朝向以剧本分镜的基准全景为准')
    expect(productionOperations.content).toContain('动作与表情的变化、对白原句和说话语气')
    expect(productionOperations.content).toContain('在卷内已有镜头之间插镜')
    expect(productionOperations.content).toContain('禁止为腾位置改写')
    expect(craft).toMatchObject({ version: '1.5.0' })
    expect(craftEn).toContain('version: "1.5.0"')
    expect(craftEn).toContain('Inherit the Camera Plan from Screenplay Panels')
    expect(craftEn).toContain('Carry the Scene')
    expect(craftEn).toContain('Describe Motion When a Shot Image Exists')
    expect(craftEn).toContain('Never omit it silently.')
    for (const path of ['references/acting-performance.md', 'references/shot-timing.md']) {
      const screenplayReference = await callSkillTool(realDir, { skillId: 'storyboarding', path })
      const productionReference = await callSkillTool(realDir, { skillId: 'production-shot-craft', path })
      expect(screenplayReference.error?.code).toBe('SKILL_PATH_NOT_ALLOWED')
      expect(productionReference).toMatchObject({ skillId: 'production-shot-craft', path, content: expect.any(String) })
    }
  })

  test('keeps uninterrupted takes as one production shot with ordered single-frame references', async () => {
    const realDir = defaultAgentSkillsDir()
    const screenplay = await callSkillTool(realDir, { skillId: 'storyboarding' })
    const screenplayOperations = await callSkillTool(realDir, {
      skillId: 'storyboarding', path: 'references/system-operation.md',
    })
    const production = await callSkillTool(realDir, { skillId: 'production-storyboarding' })
    const productionOperations = await callSkillTool(realDir, {
      skillId: 'production-storyboarding', path: 'references/system-operation.md',
    })
    const craft = await callSkillTool(realDir, { skillId: 'production-shot-craft' })
    const craftEn = readFileSync(new URL('creative/production-shot-craft/SKILL.en.md', realDir), 'utf8')
    const video = await callSkillTool(realDir, { skillId: 'video-generation' })
    const promptWriting = await callSkillTool(realDir, { skillId: 'video-prompt-writing' })

    expect(screenplay).toMatchObject({ version: '2.6.0' })
    expect(screenplay.content).toContain('有截图时，生图沿用机位、构图、站位、姿态和遮挡')
    expect(screenplayOperations.content).toContain('stageReferenceAssetId')
    expect(screenplay.content).toContain('每张场次分镜卡呈现一个可独立成图的关键画面')
    expect(screenplay.content).toContain('禁止宫格')
    expect(screenplayOperations.content).toContain('每张卡独立调用')
    expect(screenplayOperations.content).toContain('单帧满画幅')

    expect(production).toMatchObject({ version: '1.5.0' })
    expect(productionOperations.content).toContain('openingImageSource')
    expect(production.content).toContain('# 制片胶片镜头')
    expect(production.content).toContain('每个一镜到底对应一张制片镜头卡')
    expect(production.content).toContain('不要按分镜卡数量拆成多个镜头')
    expect(production.content).toContain('`referenceFrameNodeIds` 记录卷内外部图片节点的连线顺序，从起幅到中间状态再到落幅')
    expect(production.content).toContain('每个目标镜头只写入或替换起幅，保留已连接的后续帧')
    expect(productionOperations.content).toContain('干净的起幅单帧')
    expect(productionOperations.content).toContain('每张图只对应一个时间点，且必须是单帧满画幅')
    expect(productionOperations.content).toContain('宫格、分屏或拼贴不能作为参考帧')
    expect(productionOperations.content).toContain('保留该镜头已连接的后续帧和原共享节点')

    expect(craft.content).toContain('一镜到底与多张分镜参考')
    expect(craft.content).toContain('## 制片镜头的表演提示词')
    expect(craft.content).toContain('同一镜头、全程无切镜')
    expect(craft.content).toContain('模型只支持首帧和尾帧时')
    expect(craftEn).toContain('One Uninterrupted Take with Multiple Storyboard References')
    expect(craftEn).toContain('Acting in Production Shot Prompts')
    expect(craftEn).toContain('same shot, no cuts')

    expect(video).toMatchObject({ version: '1.5.0' })
    expect(video.content).toContain('openingImageAssetId')
    expect(video.content).toContain('多张分镜图约束同一个连续镜头')
    expect(video.content).toContain('`keyframeAssetIds` 按顺序')
    expect(video.content).toContain('`referenceAssetIds` 按起幅、落幅')
    expect(promptWriting).toMatchObject({ version: '1.3.0' })
    expect(promptWriting.content).toContain('起幅 → 中间节点 → 落幅')
  })

  test('ships character appearance guidance with sourced nationality and era dimensions', async () => {
    const realDir = defaultAgentSkillsDir()
    const main = await callSkillTool(realDir, { skillId: 'character-appearance' })
    const dimensions = await callSkillTool(realDir, {
      skillId: 'character-design',
      path: 'references/dimensions.md',
    })
    const operations = await callSkillTool(realDir, {
      skillId: 'character-appearance',
      path: 'references/system-operation.md',
    })

    expect(main).toMatchObject({ skillId: 'character-appearance', path: 'SKILL.md', version: '1.3.0' })
    expect(main.content).toContain('十维度')
    expect(main.content).toContain('国籍/族裔')
    expect(main.content).toContain('时代')
    expect(main.content).toContain('剧本')
    expect(main.content).toContain('小传')
    expect(dimensions.content).toContain('### [国籍/族裔]')
    expect(dimensions.content).toContain('### [时代]')
    expect(dimensions.content).toContain('角色小传')
    expect(operations.content).toContain('appearance')
    expect(operations.content).toContain('avatar')
    expect(operations.content).toContain('国籍/族裔')
    expect(operations.content).toContain('时代')
    expect(main.content).toContain('[呈现]')
    expect(main.content).toContain('纯色背景')
    expect(main.content).toContain('肩颈自然露出')
    expect(operations.content).toContain('形象图呈现行')
    expect(operations.content).toContain('非人类角色')
    expect(dimensions.content).not.toContain('[呈现]')
    expect(operations.content).toContain('[呈现]')
  })

  test('loads the built-in Camera Studio workflow and all editor references', async () => {
    const realDir = defaultAgentSkillsDir()
    const skillId = 'camera-studio-production'
    const references = {
      'references/scene-layout.md': [
        '室内搭建顺序', '形状不符', '方形门', '弧形的门', '基础几何体',
        '剧本的主要语言', '系统界面语言', '参照布景图搭建 3D 场景',
      ],
      'references/animation-review.md': [],
      'references/modeling-27.md': ['selectModels', 'meshJoin', 'meshSeparate', 'meshKnife', 'bridgeLoops', 'gridFill', 'bevelEdges', 'reselect', 'intersections',
        'boolean', 'setBooleanOperand', 'freeze', 'duplicateModifier', 'linked'],
      'references/workbench-24.md': ['editMeshes', 'setClipBlend', 'editActionKeys', 'setActionCurve', 'ik_contact', 'bake_motion', 'operation.motion'],
      'references/scene-pipe.md': ['inspect_camera_studio_context', 'createMesh', 'editTopology', 'expectedGeneration', 'validate_camera_studio_pipe', 'executePipe', 'editModifiers', 'bakeModel', 'root_motion'],
      'references/model-library.md': ['glTF', '.bin', 'FBX', 'assets.saveModel'],
      'references/editor-workflows.md': ['动画片段', '路径片段', 'Fullbody IK'],
    }
    const main = await callSkillTool(realDir, { skillId })

    expect(discoverAgentSkills(realDir)).toContainEqual({
      id: skillId, group: 'system', version: main.version, description: expect.any(String),
    })
    expect(main).toMatchObject({
      skillId, path: 'SKILL.md', references: expect.arrayContaining(Object.keys(references)),
    })
    expect(main.content).toContain('camera-studio-character-posing')
    expect(main.content).toContain('不要接管编辑器')
    expect(main.content).toContain('先图后 3D')
    expect(main.content).toContain('先 3D 后图')
    expect(main.content).toContain('referenceAssetIds')
    for (const [path, expectedTerms] of Object.entries(references)) {
      const reference = await callSkillTool(realDir, { skillId, path })
      expect(reference).toMatchObject({
        skillId, path, version: main.version, content: expect.any(String),
      })
      expect(reference.content?.trim()).toBeTruthy()
      for (const term of expectedTerms) expect(reference.content).toContain(term)
    }
  })

  test('asks image-first or 3D-first before AI set image generation', async () => {
    const realDir = defaultAgentSkillsDir()
    const system = await callSkillTool(realDir, { skillId: 'system-operation' })
    const operations = await callSkillTool(realDir, { skillId: 'system-operation', path: 'references/operations.md' })
    const operationsEn = readFileSync(
      new URL('system/system-operation/references/operations.en.md', realDir), 'utf8',
    )
    expect(system).toMatchObject({ skillId: 'system-operation', version: '1.1.0' })
    expect(operations.content).toContain('先图后 3D')
    expect(operations.content).toContain('先 3D 后图')
    expect(operationsEn).toContain('image first, then 3D')
    expect(operationsEn).toContain('3D first, then image')
  })

  test('loads the character posing skill and validates its local IK example against the stage input', async () => {
    const realDir = defaultAgentSkillsDir()
    const skillId = 'camera-studio-character-posing'
    const skill = await callSkillTool(realDir, { skillId })
    expect(skill.content).toContain('不要接管编辑器')
    expect(discoverAgentSkills(realDir)).toContainEqual({
      id: skillId, group: 'system', version: skill.version, description: expect.stringContaining('人体姿势'),
    })
    expect(skill).toMatchObject({
      skillId, path: 'SKILL.md', references: [
        'references/reference-image.md', 'references/ik-controls.md', 'references/bone-transforms.md',
        'references/pose-recipes.md', 'references/recovery.md',
      ],
    })
    const references = await Promise.all(skill.references!.map((path) => callSkillTool(realDir, { skillId, path })))
    expect(references.map(({ content }) => content)).toEqual([
      expect.stringContaining('read_asset_image'), expect.stringContaining('poseControls'),
      expect.stringContaining('applyCustomPose'), expect.stringContaining('坐上椅子'),
      expect.stringContaining('REVISION_CONFLICT'),
    ])
    const ik = references.find(({ path }) => path === 'references/ik-controls.md')
    const example = ik?.content?.match(/```json\n([\s\S]*?)\n```/)?.[1]
    expect(example).toBeDefined()
    const stageEdit = cameraAgentInputs.editStage.parse(JSON.parse(example!))
    expect(stageEdit.operation).toMatchObject({ type: 'adjustPose', mode: 'local', timeSeconds: 1.5 })
  })


  test('discovers and loads the video-generation, kling-video and seedance-video skill packages', async () => {
    const realDir = defaultAgentSkillsDir()
    expect(discoverAgentSkills(realDir).map((skill) => skill.id)).toEqual(
      expect.arrayContaining(['video-generation', 'kling-video', 'seedance-video']),
    )
    const general = await callSkillTool(realDir, { skillId: 'video-generation' })
    const kling = await callSkillTool(realDir, { skillId: 'kling-video' })
    const seedance = await callSkillTool(realDir, { skillId: 'seedance-video' })
    expect(general).toMatchObject({ skillId: 'video-generation', path: 'SKILL.md' })
    expect(general.content).toContain('submit_video_job')
    expect(kling).toMatchObject({ skillId: 'kling-video', path: 'SKILL.md' })
    expect(kling.content).toContain('@element_1')
    expect(kling.content).toContain('2.0.3')
    expect(seedance).toMatchObject({ skillId: 'seedance-video', version: '1.1.0', path: 'SKILL.md' })
    expect(seedance.content).toContain('@图片1')
    expect(seedance.content).toContain('【生成目标】主体 + 场景 + 事件\n')
    const contract = await callSkillTool(realDir, {
      skillId: 'seedance-video',
      path: 'references/prompt-contract.md',
    })
    expect(contract).toMatchObject({ path: 'references/prompt-contract.md' })
    expect(String(contract.content)).toContain('【参考素材映射】')
    expect(contract.content).toContain('未选择且用户未明确指定风格时')
  })

  test('discovers and loads post-production sound as a separate creative skill', async () => {
    const realDir = defaultAgentSkillsDir()
    const skillId = 'post-production-sound'
    expect(discoverAgentSkills(realDir)).toContainEqual({
      id: skillId, group: 'creative', version: '1.0.0', description: expect.stringContaining('Cue Sheet'),
    })
    const skill = await callSkillTool(realDir, { skillId })
    expect(skill).toMatchObject({ skillId, path: 'SKILL.md', version: '1.0.0' })
    expect(skill.content).toContain('## 按实际时间码交付 Cue Sheet')
    expect(skill.content).toContain('## 只有剧本或分镜时的暂定方案')
  })

  test('bundles every package with consistent versions and resolvable local references', () => {
    const realDir = defaultAgentSkillsDir()
    const catalog = discoverAgentSkills(realDir)
    for (const group of ['system', 'creative'] as const) {
      const root = new URL(`${group}/`, realDir)
      const folders = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())
      expect(catalog.filter((entry) => entry.group === group).map(({ id }) => id).sort())
        .toEqual(folders.map(({ name }) => name).sort())
      for (const skill of catalog.filter((entry) => entry.group === group)) {
        const dir = new URL(`${skill.id}/`, root)
        const documents = readdirSync(dir, { encoding: 'utf8', recursive: true }).filter((file) => file.endsWith('.md'))
        expect(skill.version).toMatch(/^\d+\.\d+\.\d+$/)
        for (const file of documents) {
          const url = new URL(file.replaceAll('\\', '/'), dir)
          const markdown = readFileSync(url, 'utf8')
          if (/^SKILL(?:\.[a-z-]+)?\.md$/i.test(file)) {
            expect(markdown).toMatch(new RegExp(`^name: ${skill.id}$`, 'm'))
            expect(markdown).toMatch(new RegExp(`^  version: ['"]${skill.version.replaceAll('.', '\\.')}['"]$`, 'm'))
          }
          for (const [, link] of markdown.matchAll(/\]\(([^\s):]+\.md)\)/g)) {
            expect(existsSync(new URL(link!, url)), `${group}/${skill.id}/${file} links to ${link}`).toBe(true)
          }
        }
      }
    }
  })
})
