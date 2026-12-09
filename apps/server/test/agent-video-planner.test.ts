import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { closeDb, createDb } from '../src/db/index.js'
import { characters, sets, props, videoGenJobs } from '../src/db/schema.js'
import { storeAsset } from '../src/storage/assets.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { AgentVideoPlanner } from '../src/videogen/agent-planner.js'
import type { AgentLlmProvider } from '@dreamloom/agent-runtime'
import type { VideoGenProvider } from '../src/videogen/types.js'

const WS = 'drama_agent_video'
const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

type GenerateResult = Awaited<ReturnType<MockLanguageModelV4['doGenerate']>>
const USAGE: GenerateResult['usage'] = {
  inputTokens: { total: 0, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 0, text: undefined, reasoning: undefined },
}

function toolCallStep(input: Record<string, unknown>, toolName = 'submit_video_job', toolCallId = 'c1'): GenerateResult {
  return {
    content: [{ type: 'tool-call', toolCallId, toolName, input: JSON.stringify(input) }],
    finishReason: { unified: 'tool-calls', raw: undefined },
    usage: USAGE,
    warnings: [],
  }
}
const textStep = (text: string): GenerateResult => ({
  content: [{ type: 'text', text }],
  finishReason: { unified: 'stop', raw: undefined },
  usage: USAGE,
  warnings: [],
})

function fakeVideoGen(options: {
  maxReferenceImages?: number
  maxTotalImages?: number
  mixedReferences?: boolean
  keyframes?: boolean
  aspectRatios?: VideoGenProvider['capabilities']['aspectRatios']
} = {}): { providers: Map<string, VideoGenProvider>; defaultProvider: string } {
  const maxReferenceImages = options.maxReferenceImages ?? 4
  return {
    providers: new Map([
      [
        'fake-video',
        {
          id: 'fake-video',
          capabilities: {
            modes: ['text_to_video', 'image_to_video'],
            aspectRatios: options.aspectRatios ?? ['16:9', '9:16', '1:1', '4:3', '3:4', 'adaptive'],
            durationRange: [1, 60],
            resolutions: ['720p'],
            maxFrames: 2,
            maxKeyframes: options.keyframes === false ? 0 : 4,
            maxReferenceImages,
            ...(options.maxTotalImages !== undefined ? { maxTotalImages: options.maxTotalImages } : {}),
            frameInput: 'bytes',
            supports: {
              seed: false,
              negativePrompt: false,
              watermark: false,
              audio: false,
              cameraFixed: false,
              lastFrame: true,
              keyframes: options.keyframes !== false,
              mixedReferences: options.mixedReferences ?? true,
            },
            execution: 'async',
          },
          async generate() {
            return { kind: 'pending', providerTaskId: 'fake_video_task' }
          },
          async checkTask(taskId) {
            return { kind: 'pending', providerTaskId: taskId }
          },
        } satisfies VideoGenProvider,
      ],
    ]),
    defaultProvider: 'fake-video',
  }
}

function fakeLlm(steps: GenerateResult[] | (() => Promise<GenerateResult>)): AgentLlmProvider {
  const model = new MockLanguageModelV4({ doGenerate: steps })
  return {
    id: 'mock',
    capabilities: { models: ['mock'], toolCalling: true },
    model: () => model,
  }
}

function planner(llmSteps: Parameters<typeof fakeLlm>[0], videoGen = fakeVideoGen()) {
  return new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen,
    llm: { providers: new Map([['mock', fakeLlm(llmSteps)]]), defaultProvider: 'mock' },
    planTimeoutMs: 2000,
  })
}

let tmp: string
let db: ReturnType<typeof createDb>

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dreamloom-agent-video-'))
  db = createDb(join(tmp, 'app.db'), migrationsFolder)
})
afterAll(() => {
  closeDb(db)
  rmSync(tmp, { recursive: true, force: true })
})

const storage = () => createLocalObjectStorage(join(tmp, 'assets'))

async function seedImage(type: 'storyboard_shot' | 'character_avatar' | 'set_image' | 'prop_image') {
  const { assetId } = await storeAsset(
    { db, storage: storage() },
    { dramaId: WS, type, buffer: TINY_PNG, mimeType: 'image/png' },
  )
  return assetId
}

async function seedEntityImage(
  kind: 'character' | 'set' | 'prop',
  id: string,
  name: string,
  field: 'avatarAssetId' | 'imageAssetId' = kind === 'character' ? 'avatarAssetId' : 'imageAssetId',
) {
  const base = { id, dramaId: WS, name, createdAt: 1, updatedAt: 1 }
  if (kind === 'character') await db.insert(characters).values({ ...base, color: 'slate' })
  else if (kind === 'set') await db.insert(sets).values(base)
  else await db.insert(props).values(base)
  const assetId = await seedImage(
    kind === 'character' ? 'character_avatar' : kind === 'set' ? 'set_image' : 'prop_image',
  )
  if (kind === 'character') await db.update(characters).set({ [field]: assetId }).where(eq(characters.id, id))
  else if (kind === 'set') await db.update(sets).set({ [field]: assetId }).where(eq(sets.id, id))
  else await db.update(props).set({ [field]: assetId }).where(eq(props.id, id))
  return assetId
}

function rollBrief(setName = '旧码头', references?: string[]) {
  return {
    shotDescription: '码头追逐',
    camera: { movement: '推镜' },
    characters: [],
    set: { name: setName, description: '雨夜' },
    shots: [{ text: '阿黎跑过栈桥', durationSec: 5, shotId: 'shot_1' }],
    ...(references ? { references } : {}),
  }
}

function rollBody(overrides: Record<string, unknown> = {}) {
  return {
    prompt: '雨夜码头,阿黎掏出青铜罗经',
    mode: 'text_to_video',
    aspectRatio: '16:9',
    durationSec: 5,
    resolution: '720p',
    sceneId: 'scene_1',
    rollId: 'roll_1',
    timeline: [{ text: '阿黎跑过栈桥', durationSec: 5, shotId: 'shot_1' }],
    brief: rollBrief(),
    ...overrides,
  }
}

test('rejects a disabled video model before calling the planning LLM', async () => {
  const videoGen = fakeVideoGen()
  const provider = videoGen.providers.get('fake-video')!
  videoGen.providers.set(provider.id, {
    ...provider,
    defaultModel: 'enabled',
    models: [{ id: 'enabled', label: 'Enabled' }],
  })
  let planningCalls = 0
  const plan = planner(async () => {
    planningCalls += 1
    return textStep('Skip submission')
  }, videoGen)

  await expect(plan.createAgentJob(WS, rollBody({ model: 'disabled' }))).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  expect(planningCalls).toBe(0)
})

test.each([true, false])('preserves the planned video pair when settings change (still enabled: %s)', async (stillEnabled) => {
  const videoGen = fakeVideoGen()
  const provider = videoGen.providers.get('fake-video')!
  const original = { id: 'original', label: 'Original' }
  const replacement = { id: 'replacement', label: 'Replacement' }
  videoGen.providers.set(provider.id, { ...provider, defaultModel: original.id, models: [original, replacement] })
  videoGen.providers.set('new-default', { ...provider, id: 'new-default', defaultModel: replacement.id, models: [replacement] })
  let planned = false
  const plan = planner(async () => {
    if (planned) return textStep('Planning is complete')
    planned = true
    videoGen.defaultProvider = 'new-default'
    videoGen.providers.set(provider.id, {
      ...provider, defaultModel: replacement.id, models: stillEnabled ? [original, replacement] : [replacement],
    })
    return toolCallStep({})
  }, videoGen)

  const result = plan.createAgentJob(WS, rollBody())
  if (stillEnabled) {
    await expect(result).resolves.toMatchObject({
      provider: 'fake-video',
      model: 'original',
      request: { model: 'original' },
      status: 'running',
    })
  } else {
    await expect(result).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  }
})

test('Agent 按整卷提示词动态选角色道具,保留布景锚点且 IDs/labels 同序', async () => {
  const setAsset = await seedEntityImage('set', 'video_set_dynamic', '旧码头')
  const characterAsset = await seedEntityImage('character', 'video_character_dynamic', '阿黎')
  const propAsset = await seedEntityImage('prop', 'video_prop_dynamic', '青铜罗经')
  const job = await planner([
    toolCallStep({
      characterIds: ['video_character_dynamic'],
      setIds: ['video_set_dynamic'],
      propIds: ['video_prop_dynamic'],
      note: '整卷提示词包含角色与道具',
    }),
    textStep('已提交'),
  ]).createAgentJob(WS, rollBody({
    referenceImageAssetIds: [setAsset],
    brief: rollBrief('旧码头', ['布景「旧码头」堪景图']),
  }))

  const request = job.request as {
    referenceImageAssetIds: string[]
    autoReferences: boolean
    rollId: string
    timeline: unknown[]
    brief: { references: string[]; note: string; shots: unknown[]; characters: Record<string, unknown>[] }
  }
  expect(request.referenceImageAssetIds).toEqual([setAsset, characterAsset, propAsset])
  expect(request.brief.references).toEqual([
    '布景「旧码头」堪景图',
    '角色「阿黎」形象图',
    '道具「青铜罗经」设定图',
  ])
  expect(request.brief.note).toBe('整卷提示词包含角色与道具')
  expect(request.brief.characters).toEqual([
    { characterId: 'video_character_dynamic', name: '阿黎', avatarAssetId: characterAsset },
  ])
  expect(request.autoReferences).toBe(false)
  expect(request.rollId).toBe('roll_1')
  expect(request.timeline).toHaveLength(1)
  expect(request.brief.shots).toHaveLength(1)
})

test('Agent 旧 locationIds 入参仍按布景处理', async () => {
  const setAsset = await seedEntityImage('set', 'video_set_legacy_ids', '旧码头')
  const job = await planner([
    toolCallStep({ locationIds: ['video_set_legacy_ids'] }),
    textStep('已提交'),
  ]).createAgentJob(WS, rollBody())

  const request = job.request as { referenceImageAssetIds: string[]; brief: { references: string[] } }
  expect(request.referenceImageAssetIds).toEqual([setAsset])
  expect(request.brief.references).toEqual(['布景「旧码头」堪景图'])
})

test('同一 planner 的每次任务都按当次提示词重新选择,不复用上一卷参考', async () => {
  const first = await seedEntityImage('character', 'video_character_first', '第一位')
  const second = await seedEntityImage('character', 'video_character_second', '第二位')
  const plan = planner([
    toolCallStep({ characterIds: ['video_character_first'] }), textStep('第一次'),
    toolCallStep({ characterIds: ['video_character_second'] }), textStep('第二次'),
  ])
  const firstJob = await plan.createAgentJob(WS, rollBody({ prompt: '第一位出场' }))
  const secondJob = await plan.createAgentJob(WS, rollBody({ prompt: '第二位出场' }))
  expect((firstJob.request as { referenceImageAssetIds: string[] }).referenceImageAssetIds).toEqual([first])
  expect((secondJob.request as { referenceImageAssetIds: string[] }).referenceImageAssetIds).toEqual([second])
})

test('manual + adaptive 锁参考,只规划画幅且完整保留时间轴与首帧', async () => {
  const manual = await seedImage('storyboard_shot')
  const firstFrame = await seedImage('storyboard_shot')
  const extra = await seedEntityImage('character', 'video_character_manual_extra', '不应加入')
  const job = await planner([
    toolCallStep({ aspectRatio: '9:16', characterIds: ['video_character_manual_extra'] }),
    textStep('竖屏'),
  ]).createAgentJob(WS, rollBody({
    referenceMode: 'manual',
    aspectRatio: 'adaptive',
    mode: 'image_to_video',
    firstFrameAssetId: firstFrame,
    referenceImageAssetIds: [manual],
    brief: rollBrief('旧码头', ['手动角色']),
  }))
  const request = job.request as {
    aspectRatio: string
    referenceImageAssetIds: string[]
    firstFrameAssetId: string
    timeline: unknown[]
    brief: { references: string[] }
  }
  expect(request.aspectRatio).toBe('9:16')
  expect(request.referenceImageAssetIds).toEqual([manual])
  expect(request.referenceImageAssetIds).not.toContain(extra)
  expect(request.firstFrameAssetId).toBe(firstFrame)
  expect(request.timeline).toHaveLength(1)
  expect(request.brief.references).toEqual(['手动角色'])
})

test('非原生 adaptive provider 不接受 Agent 提交的不受支持画幅', async () => {
  const job = await planner([
    toolCallStep({ aspectRatio: '4:3' }), textStep('选择了不受支持的画幅'),
  ], fakeVideoGen({ aspectRatios: ['16:9', '9:16'] })).createAgentJob(WS, rollBody({
    aspectRatio: 'adaptive',
  }))
  expect((job.request as { aspectRatio: string }).aspectRatio).toBe('16:9')
})

test('非原生 adaptive provider 未配置 LLM 时回退到受支持的具体画幅', async () => {
  const plan = new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen: fakeVideoGen({ aspectRatios: ['9:16', '16:9'] }),
    llm: { providers: new Map() },
  })
  const job = await plan.createAgentJob(WS, rollBody({ aspectRatio: 'adaptive' }))
  const request = job.request as { aspectRatio: string; brief: { note: string } }
  expect(request.aspectRatio).toBe('16:9')
  expect(request.brief.note).toContain('未配置 Agent LLM')
})

test('固定画幅不被 Agent 工具覆盖', async () => {
  const job = await planner([
    toolCallStep({ aspectRatio: '9:16' }), textStep('不应改画幅'),
  ]).createAgentJob(WS, rollBody({ aspectRatio: '4:3' }))
  expect((job.request as { aspectRatio: string }).aspectRatio).toBe('4:3')
})

test('选中实体缺少参考图仍创建视频任务并记录提示', async () => {
  await db.insert(characters).values({
    id: 'video_character_no_image', dramaId: WS, name: '无图角色', color: 'slate', createdAt: 1, updatedAt: 1,
  })
  const job = await planner([
    toolCallStep({ characterIds: ['video_character_no_image'] }), textStep('继续'),
  ]).createAgentJob(WS, rollBody({ prompt: '无图角色经过' }))
  expect(job.status).toBe('running')
  expect((job.request as { brief: { note: string } }).brief.note).toContain('缺少参考图')
})

test('未配置 Agent LLM 时保留入口安全参考并记录规划降级', async () => {
  const anchor = await seedImage('storyboard_shot')
  const plan = new AgentVideoPlanner({
    db, storage: storage(), videoGen: fakeVideoGen(), llm: { providers: new Map() },
  })
  const job = await plan.createAgentJob(WS, rollBody({
    referenceImageAssetIds: [anchor], brief: rollBrief('旧码头', ['布景锚点']),
  }))
  const request = job.request as { referenceImageAssetIds: string[]; autoReferences: boolean; brief: { note: string } }
  expect(request.referenceImageAssetIds).toEqual([anchor])
  expect(request.autoReferences).toBe(false)
  expect(request.brief.note).toContain('未配置 Agent LLM')
})

test('规划超时后仍按原请求创建任务', async () => {
  const hanging = new MockLanguageModelV4({ doGenerate: () => new Promise<GenerateResult>(() => {}) })
  const plan = new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen: fakeVideoGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => hanging }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 50,
  })
  const job = await plan.createAgentJob(WS, rollBody())
  expect(job.status).toBe('running')
  expect((job.request as { brief: { note: string } }).brief.note).toContain('规划超时')
})

test('视频工具创建成功后后续规划报错,不重复降级创建任务', async () => {
  let llmCalls = 0
  const failingAfterSubmit = new MockLanguageModelV4({
    doGenerate: async () => {
      llmCalls += 1
      if (llmCalls === 1) return toolCallStep({ note: '首次提交成功' })
      throw new Error('工具后规划失败')
    },
  })
  const plan = new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen: fakeVideoGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => failingAfterSubmit }]]),
      defaultProvider: 'mock',
    },
  })
  const before = await db.select().from(videoGenJobs).where(eq(videoGenJobs.dramaId, WS))
  const job = await plan.createAgentJob(WS, rollBody({ prompt: '成功后模型报错仍只创建一次' }))
  const after = await db.select().from(videoGenJobs).where(eq(videoGenJobs.dramaId, WS))

  expect(after).toHaveLength(before.length + 1)
  expect((job.request as { brief: { note: string } }).brief.note).toBe('首次提交成功')
})

test('视频提交进行中发生规划超时,等待原提交且不重复创建任务', async () => {
  const videoGen = fakeVideoGen()
  const provider = videoGen.providers.get('fake-video')!
  let generateCalls = 0
  provider.generate = async () => {
    generateCalls += 1
    if (generateCalls === 1) await new Promise((resolve) => setTimeout(resolve, 80))
    return { kind: 'pending', providerTaskId: `fake_task_${generateCalls}` }
  }
  const submitting = new MockLanguageModelV4({ doGenerate: async () => toolCallStep({ note: '提交中' }) })
  const plan = new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen,
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => submitting }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 20,
  })
  const before = await db.select().from(videoGenJobs).where(eq(videoGenJobs.dramaId, WS))
  const job = await plan.createAgentJob(WS, rollBody({ prompt: '提交中超时仍只创建一次' }))
  await new Promise((resolve) => setTimeout(resolve, 100))
  const after = await db.select().from(videoGenJobs).where(eq(videoGenJobs.dramaId, WS))

  expect(generateCalls).toBe(1)
  expect(after).toHaveLength(before.length + 1)
  expect((job.request as { brief: { note: string } }).brief.note).toBe('提交中')
})

test('provider 不支持外观参考时去参考继续生成', async () => {
  const anchor = await seedImage('storyboard_shot')
  let llmCalls = 0
  const counting = new MockLanguageModelV4({
    doGenerate: async () => { llmCalls += 1; return textStep('不应调用') },
  })
  const plan = new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen: fakeVideoGen({ maxReferenceImages: 0 }),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => counting }]]),
      defaultProvider: 'mock',
    },
  })
  const job = await plan.createAgentJob(WS, rollBody({ referenceImageAssetIds: [anchor] }))
  const request = job.request as { referenceImageAssetIds?: string[]; brief: { note: string; references?: string[] } }
  expect(request.referenceImageAssetIds ?? []).toEqual([])
  expect(request.brief.references ?? []).toEqual([])
  expect(request.brief.note).toContain('不支持参考图')
  expect(llmCalls).toBe(0)
})

test('provider 禁止关键帧与外观参考混用时保留首帧和关键帧,仅去外观参考', async () => {
  const firstFrame = await seedImage('storyboard_shot')
  const keyframe = await seedImage('storyboard_shot')
  const appearance = await seedImage('storyboard_shot')
  const job = await planner([
    toolCallStep({}), textStep('不应改写帧'),
  ], fakeVideoGen({ mixedReferences: false })).createAgentJob(WS, rollBody({
    mode: 'image_to_video',
    firstFrameAssetId: firstFrame,
    keyframeAssetIds: [keyframe],
    referenceImageAssetIds: [appearance],
    brief: rollBrief('旧码头', ['外观参考']),
  }))
  const request = job.request as {
    firstFrameAssetId: string
    keyframeAssetIds: string[]
    referenceImageAssetIds?: string[]
    brief: { note: string; references?: string[] }
  }
  expect(request.firstFrameAssetId).toBe(firstFrame)
  expect(request.keyframeAssetIds).toEqual([keyframe])
  expect(request.referenceImageAssetIds ?? []).toEqual([])
  expect(request.brief.references ?? []).toEqual([])
  expect(request.brief.note).toContain('不能混用')
})

test('布景锚点在参考上限内优先,Agent 追加项按顺序截断', async () => {
  const set = await seedEntityImage('set', 'video_set_cap', '优先布景')
  const character = await seedEntityImage('character', 'video_character_cap', '容量内角色')
  await seedEntityImage('prop', 'video_prop_cap', '超上限道具')
  const job = await planner([
    toolCallStep({
      setIds: ['video_set_cap'],
      characterIds: ['video_character_cap'],
      propIds: ['video_prop_cap'],
    }),
    textStep('ok'),
  ], fakeVideoGen({ maxReferenceImages: 2 })).createAgentJob(WS, rollBody({
    referenceImageAssetIds: [set], brief: rollBrief('优先布景', ['布景「优先布景」堪景图']),
  }))
  const request = job.request as { referenceImageAssetIds: string[]; brief: { references: string[] } }
  expect(request.referenceImageAssetIds).toEqual([set, character])
  expect(request.brief.references).toEqual(['布景「优先布景」堪景图', '角色「容量内角色」形象图'])
})

test('智能补全:显性锚点标签注入规划提示,要求 Agent 只补充未覆盖实体', async () => {
  const anchor = await seedEntityImage('character', 'video_anchor_prompt', '林萧')
  let capturedPrompt = ''
  const steps = [toolCallStep({}), textStep('ok')]
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      capturedPrompt = JSON.stringify(options.prompt)
      const step = steps.shift()
      if (!step) throw new Error('no more steps')
      return step
    },
  })
  const plan = new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen: fakeVideoGen(),
    llm: {
      providers: new Map([
        ['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }],
      ]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  await plan.createAgentJob(WS, rollBody({
    referenceImageAssetIds: [anchor],
    brief: rollBrief('旧码头', ['角色「林萧」形象图']),
  }))
  expect(capturedPrompt).toContain('角色「林萧」形象图')
  expect(capturedPrompt).toContain('补充')
})

const CJK = /[一-鿿]/

type CapturedCall = {
  prompt: unknown
  tools: { name: string; description?: string }[] | undefined
}

function captureModel(steps: GenerateResult[]) {
  const calls: CapturedCall[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls.push({ prompt: options.prompt, tools: options.tools as CapturedCall['tools'] })
      const step = steps.shift()
      if (!step) throw new Error('no more steps')
      return step
    },
  })
  return { model, calls }
}

function messageTexts(prompt: unknown, role: string): string {
  return (prompt as { role?: string; content?: unknown }[])
    .filter((m) => m.role === role)
    .flatMap((m) => contentTexts(m.content))
    .join('\n')
}

function contentTexts(content: unknown): string[] {
  if (typeof content === 'string') return [content]
  if (!Array.isArray(content)) return []
  return content.map((c) => (typeof c === 'string' ? c : ((c as { text?: string }).text ?? '')))
}

function capturedModelText(call: CapturedCall): string {
  const body = (call.prompt as { content?: unknown }[]).flatMap((m) => contentTexts(m.content)).join('\n')
  const toolText = (call.tools ?? []).map((t) => `${t.name}: ${t.description ?? ''}`).join('\n')
  return `${body}\n${toolText}`
}

const VIDEO_PLANNER_SYSTEM_ZH = [
  '你是视频外观参考规划器。根据本次整卷提示词与镜头时间轴,判断明确提到了哪些已登记的角色、布景、道具,然后调用 submit_video_job。',
  '规则:',
  '- 先调用 list_characters / list_sets / list_props 查看实体(可只查相关类别)。',
  '- 只选提示词或时间轴明确出现、或指代能唯一对应的实体;没有把握就不选。',
  '- 不存在的实体不要编造;实体缺少图片时仍提交,由系统记录缺少参考图。',
  '- 把用户提示词规范化为一段连贯的创作提示词:保留角色姓名、外观/造型要点、运镜与时间轴顺序;不新增剧本外事件。',
  '沿用原提示词和时间轴的叙事任务与观众新增的信息，把它们写成可见动作或可听线索。保留对白原句、已有的对白和反应时长，以及段末可见状态。',
  '- 保留原提示词或时间轴明确指定的美术风格。没有指定时省略风格描述,不要自行添加或推断画风、渲染媒介、调色或风格参考。',
  '- 为引用的素材写明用途与作用范围;提交相关实体 id、造型意图和素材用途。',
  '镜头描述或素材用途已确认是同一件道具时，保留首帧中该件道具的位置或持有者、状态及后续移动；独立道具图只补这件道具的外观，数量由镜头决定。仅凭同名或同款不能合并不同实物。',
  '- 不要改写时间轴、首帧、尾帧或关键帧;不要输出 Provider JSON 或模型参数;一次任务只调用一次 submit_video_job。',
].join('\n')

test('locale=zh-CN 时规划器按原始内容规划，不自行指定风格', async () => {
  const { model, calls } = captureModel([toolCallStep({}), textStep('ok')])
  const plan = new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen: fakeVideoGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  await plan.createAgentJob(WS, rollBody(), 'zh-CN')
  expect(calls.length).toBeGreaterThan(0)
  const call = calls[0]!
  expect(messageTexts(call.prompt, 'system')).toBe(VIDEO_PLANNER_SYSTEM_ZH)
  const body = rollBody()
  expect(messageTexts(call.prompt, 'user')).toBe(
    `本次整卷内容:\n${body.prompt}\n镜头时间轴:\n${JSON.stringify(body.timeline)}`,
  )
  const submit = (call.tools ?? []).find((t) => t.name === 'submit_video_job')
  expect(submit?.description).toBe('提交视频任务:选择相关实体、给出规范化创作提示词、造型意图与素材用途;adaptive 请求另选画幅。其他参数由系统注入。')
})

test.each(['en', 'ja'] as const)('locale=%s uses the English planning and style rules', async (locale) => {
  const anchor = await seedEntityImage('character', `video_anchor_${locale}`, 'Lin Xiao')
  const { model, calls } = captureModel([toolCallStep({ aspectRatio: '9:16' }), textStep('ok')])
  const plan = new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen: fakeVideoGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  await plan.createAgentJob(WS, {
    prompt: 'Rainy night, Lin Xiao runs across the pier',
    mode: 'text_to_video',
    aspectRatio: 'adaptive',
    durationSec: 5,
    resolution: '720p',
    sceneId: 'scene_en',
    rollId: 'roll_en',
    timeline: [
      { text: 'The name on the envelope comes into focus. Lin Xiao says “That was my name.” Hold her reaction for one second. The envelope stays in her left hand as the shot ends.', shotId: 'shot_en' },
    ],
    brief: {
      shotDescription: 'dock chase',
      camera: {},
      characters: [],
      set: null,
      shots: [],
      references: ['Character "Lin Xiao" portrait'],
    },
    referenceImageAssetIds: [anchor],
  }, locale)
  expect(calls.length).toBeGreaterThan(0)
  expect(messageTexts(calls[0]!.prompt, 'system')).toContain('If no style is specified, omit style directions')
  expect(messageTexts(calls[0]!.prompt, 'system')).toContain('Keep the original dialogue, any stated time for dialogue and reactions, and the visible end state.')
  expect(messageTexts(calls[0]!.prompt, 'system')).toContain('Leave unspecified shot timing to the video model.')
  expect(messageTexts(calls[0]!.prompt, 'user')).toContain('Hold her reaction for one second. The envelope stays in her left hand as the shot ends.')
  for (const call of calls) expect(capturedModelText(call)).not.toMatch(CJK)
})

test('locale=en localizes missing-reference entity labels in the user-visible note', async () => {
  await db.insert(characters).values({
    id: 'video_character_en_missing_note', dramaId: WS, name: 'Lin Xiao', color: 'slate', createdAt: 1, updatedAt: 1,
  })
  await db.insert(sets).values({
    id: 'video_set_en_missing_note', dramaId: WS, name: 'Old Dock', createdAt: 1, updatedAt: 1,
  })
  await db.insert(props).values({
    id: 'video_prop_en_missing_note', dramaId: WS, name: 'Brass Compass', createdAt: 1, updatedAt: 1,
  })
  const job = await planner([
    toolCallStep({
      characterIds: ['video_character_en_missing_note'],
      setIds: ['video_set_en_missing_note'],
      propIds: ['video_prop_en_missing_note'],
    }),
    textStep('ok'),
  ]).createAgentJob(WS, rollBody({
    prompt: 'Lin Xiao holds the Brass Compass at Old Dock',
  }), 'en')
  expect((job.request as { brief: { note?: string } }).brief.note).toBe(
    'missing reference images: Character "Lin Xiao", Set "Old Dock", Prop "Brass Compass"',
  )
})

test('locale=en joins two planner anchor labels with English punctuation', async () => {
  const character = await seedEntityImage('character', 'video_character_en_two_anchors', 'Lin Xiao')
  const set = await seedEntityImage('set', 'video_set_en_two_anchors', 'Old Dock')
  const { model, calls } = captureModel([toolCallStep({}), textStep('ok')])
  const plan = new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen: fakeVideoGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  await plan.createAgentJob(WS, rollBody({
    referenceImageAssetIds: [character, set],
    brief: rollBrief('Old Dock', ['Character "Lin Xiao" portrait', 'Set "Old Dock" scouting image']),
  }), 'en')
  const system = messageTexts(calls[0]!.prompt, 'system')
  expect(system).toContain(
    'The user has explicitly added these reference assets: Character "Lin Xiao" portrait, Set "Old Dock" scouting image.',
  )
  expect(system).not.toContain('、')
})

test('contentLanguage constrains the normalized creative prompt independently of UI locale', async () => {
  const { model, calls } = captureModel([toolCallStep({ prompt: 'Lin Xiao runs across the pier.' }), textStep('ok')])
  const plan = new AgentVideoPlanner({
    db,
    storage: storage(),
    videoGen: fakeVideoGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, rollBody({ contentLanguage: 'en' }), 'zh-CN')
  expect(messageTexts(calls[0]!.prompt, 'system')).toContain('submit_video_job.prompt 必须完全使用English')
  expect((job.request as { contentLanguage?: string }).contentLanguage).toBe('en')
  expect((job.request as { composedPrompt?: string }).composedPrompt).toBe('Lin Xiao runs across the pier.')
})

test('passes the first frame and bound prop material to the planner with the actual prop image ID', async () => {
  const propId = 'prop_one_phone'
  const propImage = await seedEntityImage('prop', propId, '碎屏手机')
  const firstFrame = await seedImage('storyboard_shot')
  const usage = { assetId: propImage, purpose: '只补首帧妆台右侧那部手机的裂纹', scope: '她拿起这部手机的镜头' }
  const text = '首帧妆台右侧只有一部碎屏手机。她用右手拿起那部手机。'
  const { model, calls } = captureModel([
    toolCallStep({}, 'list_props', 'lookup'),
    toolCallStep({ prompt: text, propIds: [propId] }),
    textStep('ok'),
  ])
  const plan = new AgentVideoPlanner({
    db, storage: storage(), videoGen: fakeVideoGen(),
    llm: { providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]), defaultProvider: 'mock' },
    planTimeoutMs: 2000,
  })

  const job = await plan.createAgentJob(WS, rollBody({
    mode: 'image_to_video', firstFrameAssetId: firstFrame, referenceImageAssetIds: [propImage],
    brief: { ...rollBrief('妆台', ['道具「碎屏手机」设定图']), materialUsages: [usage] },
    timeline: [{ text }],
  }))

  const firstCall = calls[0]!
  expect(messageTexts(firstCall.prompt, 'system')).toContain('同一件道具')
  const source = messageTexts(firstCall.prompt, 'user')
  expect(source).toContain('"hasFirstFrame":true')
  expect(source).toContain(JSON.stringify({ assetId: propImage, label: '道具「碎屏手机」设定图' }))
  expect(source).toContain(JSON.stringify(usage))
  const lookup = JSON.stringify((calls[1]!.prompt as { role: string }[]).filter(({ role }) => role === 'tool'))
  expect(lookup).toContain('imageAssetId')
  expect(lookup).toContain(propImage)
  expect(job.request).toMatchObject({ firstFrameAssetId: firstFrame, referenceImageAssetIds: [propImage], composedPrompt: text })
})
