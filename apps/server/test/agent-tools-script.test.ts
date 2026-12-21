import { describe, expect, test } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { attachPersistence, createDramaSession, createEpisode, createHttpDramaStore, createId, restoreDrama, snapshotRowFromSession } from '@dreamloom/script-core'
import type { Character, EpisodeId, ProductionRoll, ProductionShot, Shot } from '@dreamloom/script-core'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll } from 'vitest'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { createScriptRunner } from '@dreamloom/agent-runtime/agent/script-runner'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
import { createAssetCatalog } from '../src/agent/asset-catalog.js'
import { createAssetImageTurn } from '@dreamloom/agent-runtime/agent/tools/asset-images'
import { LOCAL_USER_ID } from '../src/identity.js'
import { storeAsset } from '../src/storage/assets.js'
import { buildAgentTools } from '@dreamloom/agent-runtime/agent/tools/registry'
import type { AgentLlmProvider } from '@dreamloom/agent-runtime'
import { unusedAgentApi } from './fixtures/unused-agent-api.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

// chunk type of the mock's doStream result, derived from MockLanguageModelV3
// itself (ai v7 does not re-export LanguageModelV3StreamPart)
type V3StreamPart = Awaited<ReturnType<MockLanguageModelV3['doStream']>>['stream'] extends ReadableStream<infer P> ? P : never

const WS = 'dreamloom'

const executeScript = async () => undefined

describe('script tools', () => {
  test('all script tools declare a server executor', () => {
    const tools = buildAgentTools({
      agentApi: unusedAgentApi,
      listAssets: async () => [],
      locale: 'zh-CN',
      executeScript,
    })
    for (const name of ['read_script', 'create_episode', 'update_episode', 'delete_episode', 'read_episode_outlines', 'update_episode_outline', 'delete_episode_outline', 'create_scene', 'append_blocks', 'update_block', 'update_block_range', 'delete_block', 'create_character_cue', 'set_scene_omitted', 'move_block', 'get_shots_by_scene', 'move_storyboard_shot', 'create_storyboard_shots', 'get_production_rolls_by_scene', 'create_production_shots', 'move_production_shot', 'update_production_shot', 'delete_production_shot', 'update_storyboard_shot', 'delete_storyboard_shot', 'delete_storyboard_shots']) {
      expect(tools[name], name).toBeDefined()
      expect(tools[name]?.execute, name).toBeTypeOf('function')
    }
    expect(tools.prepare_interactive_trial).toBeUndefined()
  })

  test('storyboard writing tools require plot-driven cast and background people', () => {
    const tools = buildAgentTools({
      agentApi: unusedAgentApi,
      listAssets: async () => [],
      locale: 'zh-CN',
      executeScript,
    })
    for (const name of ['create_storyboard_shots', 'create_production_shots', 'update_production_shot', 'update_storyboard_shot']) {
      expect(tools[name]?.description, name).toContain('主要角色')
      expect(tools[name]?.description, name).toContain('背景角色')
      expect(tools[name]?.description, name).toContain('剧情、布景和时间')
      expect(tools[name]?.description, name).toContain('无人')
    }
    expect(tools.update_production_shot?.description).toContain('pshot_')
    expect(tools.update_production_shot?.description).toContain('rollId 可选')
    expect(tools.update_storyboard_shot?.description).toContain('shot_')
  })

  test('storyboard writing tools forbid rewriting neighboring cards when inserting', () => {
    const tools = buildAgentTools({
      agentApi: unusedAgentApi,
      listAssets: async () => [],
      locale: 'zh-CN',
      executeScript,
    })
    for (const name of ['create_storyboard_shots', 'create_production_shots']) {
      expect(tools[name]?.description, name).toContain('新建独立镜头')
      expect(tools[name]?.description, name).toContain('禁止改写相邻旧卡文本')
      expect(tools[name]?.description, name).toContain('图文错位')
    }
    expect(tools.create_storyboard_shots?.description).toContain('move_storyboard_shot')
    expect(tools.create_production_shots?.description).toContain('move_production_shot')
  })
})

describe('server script tools in chat', () => {
  let app: FastifyInstance
  let tmp: string
  let episodeId: string
  let interactiveFlowId: string
  let replacementInput: { rollId: string; sketches: { sourceShotId: string; productionShotId: string }[] }

  function orchestratingProvider(): AgentLlmProvider {
    return {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            const lastUserIndex = options.prompt.map(({ role }) => role).lastIndexOf('user')
            const userText = JSON.stringify(options.prompt[lastUserIndex])
            const replacingImage = userText.includes('用新草图替换分镜图') || userText.includes('确认替换分镜图')
            const toolResults = (replacingImage ? options.prompt.slice(lastUserIndex + 1) : options.prompt)
              .filter((message) => message.role === 'tool').length
            const interactive = options.tools?.some((tool) => tool.type === 'function' && tool.name === 'read_interactive_flow')
            const steps = interactive ? [
              { toolName: 'load_agent_skill', input: { skillId: 'interactive-film' } },
              { toolName: 'read_interactive_flow', input: { flowId: interactiveFlowId } },
              { toolName: 'create_interactive_node', input: { flowId: interactiveFlowId, name: '码头' } },
            ] : [
              { toolName: 'create_scene', input: { episodeId, intExt: 'INT', timeOfDay: '夜', set: '新仓库' } },
              { toolName: 'read_script', input: {} },
            ]
            if (interactive && toolResults === 0) {
              expect(options.prompt.find(({ role }) => role === 'system')?.content).toContain('interactive-film')
              expect(options.tools?.some((tool) => tool.type === 'function' && tool.name === 'prepare_interactive_trial')).toBe(true)
            }
            const confirmed = userText.includes('确认替换分镜图')
            const revision = JSON.stringify(options.prompt).match(/imageRevision[^a-f0-9]+([a-f0-9]{64})/)?.[1]
            const step = replacingImage
              ? (toolResults < (confirmed ? 1 : 2) ? {
                  toolName: 'import_production_sketches',
                  input: {
                    rollId: replacementInput.rollId,
                    sketches: replacementInput.sketches.map((sketch) => ({
                      ...sketch,
                      ...(confirmed || toolResults > 0 ? { confirmedImageRevision: revision } : {}),
                    })),
                  },
                } : undefined)
              : steps[toolResults]
            const finish = (unified: 'stop' | 'tool-calls') =>
              ({
                type: 'finish',
                finishReason: { unified, raw: unified },
                usage: {
                  inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                  outputTokens: { total: 3, text: undefined, reasoning: undefined },
                },
              }) as const
            const chunks: V3StreamPart[] = !step
              ? [
                  { type: 'text-start', id: 't1' },
                  { type: 'text-delta', id: 't1', delta: replacingImage && !confirmed ? '是否替换这张分镜图？' : '查询完成' },
                  { type: 'text-end', id: 't1' },
                  finish('stop'),
                ]
              : [
                  { type: 'tool-call', toolCallId: `tc${toolResults + 1}`, toolName: step.toolName, input: JSON.stringify(step.input) },
                  finish('tool-calls'),
                ]
            return { stream: simulateReadableStream({ chunks }) }
          },
        }),
    }
  }

  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'pi-orch-'))
    app = await buildServer({
      dbPath: join(tmp, 'app.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets')),
      agentLlm: { providers: new Map([['mock', orchestratingProvider()]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(app, [WS])
  })
  afterAll(async () => {
    await app.close()
    rmSync(tmp, { recursive: true, force: true })
  })

  function scriptStore(dramaId: string) {
    return createHttpDramaStore('/api', dramaId, async (url, init) => {
      const response = await app.inject({
        url: String(url), method: init?.method as 'GET' | 'POST' | 'PUT',
        ...(typeof init?.body === 'string' ? { payload: JSON.parse(init.body) } : {}),
      })
      return new Response(response.statusCode === 204 ? null : response.body, { status: response.statusCode })
    })
  }

  test('moves storyboard shots relative to another shot and syncs the new order', async () => {
    const dramaId = 'move-storyboard-shot'
    await registerTestDramas(app, [dramaId])
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const episodeId = createEpisode(draft, { title: '第一集' })
    const heading = draft.getEpisodeBlocks(episodeId)[0]
    if (heading?.type !== 'sceneHeading') throw new Error('missing initial scene')
    const { sceneId } = heading
    const otherEpisodeId = createEpisode(draft, { title: '第二集' })
    const otherHeading = draft.getEpisodeBlocks(otherEpisodeId)[0]
    if (otherHeading?.type !== 'sceneHeading') throw new Error('missing other scene')

    const opening: Shot = { id: 'shot_open', episodeId, sceneId, order: 0, description: '码头远景', createdAt: 1 }
    const detail: Shot = { id: 'shot_detail', episodeId, sceneId, order: 1, description: '船灯特写', createdAt: 2 }
    const reaction: Shot = {
      id: 'shot_reaction', episodeId, sceneId, order: 2, description: '船员回头',
      assetId: 'asset_reaction', canvasX: 120, canvasY: 80, durationMs: 3500, createdAt: 3,
    }
    const other: Shot = {
      id: 'shot_other', episodeId: otherEpisodeId, sceneId: otherHeading.sceneId, order: 0,
      description: '海面', createdAt: 4,
    }
    for (const shot of [opening, detail, reaction, other]) draft.upsertShot(shot)
    await store.writeSnapshot(snapshotRowFromSession(draft))
    const browser = await restoreDrama(store, dramaId)
    const agentApi = createInjectAgentApi(app, dramaId)
    const executeScript = createScriptRunner()({
      dramaId, agentApi, locale: 'zh-CN', agentMessageId: 'move-shot',
      onHistoryError: (error) => { throw error },
    })
    const tools = buildAgentTools({ agentApi, executeScript, locale: 'zh-CN', listAssets: async () => [] })
    const move = (input: unknown) => tools.move_storyboard_shot!.execute!(
      input, { toolCallId: 'move-shot', messages: [], context: {} },
    )

    expect(tools.move_storyboard_shot?.metadata).toEqual({ impact: 'write', resource: 'storyboard-shot' })
    const earlier = { shotId: reaction.id, targetShotId: opening.id, edge: 'before' }
    await expect(move(earlier)).resolves.toEqual({ shotId: reaction.id, sceneId, moved: true, order: 0 })
    await expect(move(earlier)).resolves.toMatchObject({ moved: false, order: 0 })
    await expect(move({ ...earlier, targetShotId: reaction.id })).rejects.toThrow()
    await expect(move({ ...earlier, targetShotId: 'shot_missing' })).rejects.toThrow()
    await expect(move({ ...earlier, targetShotId: other.id })).rejects.toThrow()

    const updates = await store.readUpdates(dramaId)
    expect(updates).toHaveLength(1)
    browser.importBatch(updates.map(({ bytes }) => bytes))
    expect(browser.getShotsByScene(sceneId)).toEqual([
      { ...reaction, order: 0 }, { ...opening, order: 1 }, { ...detail, order: 2 },
    ])
    expect(browser.getShotsByScene(other.sceneId)).toEqual([other])

    await expect(move({ shotId: reaction.id, targetShotId: detail.id, edge: 'after' }))
      .resolves.toEqual({ shotId: reaction.id, sceneId, moved: true, order: 2 })
    const reloaded = await restoreDrama(store, dramaId)
    expect(reloaded.getShotsByScene(sceneId)).toEqual([opening, detail, reaction])
  })

  test('creates production rolls that the browser can sync and storyboard', async () => {
    const dramaId = 'create-production-roll'
    await registerTestDramas(app, [dramaId])
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const episodeId = createEpisode(draft, { title: '第一集' })
    const heading = draft.getEpisodeBlocks(episodeId)[0]
    if (heading?.type !== 'sceneHeading') throw new Error('missing initial scene')
    const { sceneId } = heading
    await store.writeSnapshot(snapshotRowFromSession(draft))
    const browser = await restoreDrama(store, dramaId)
    const agentApi = createInjectAgentApi(app, dramaId)
    const execute = createScriptRunner()({
      dramaId, agentApi, locale: 'zh-CN', agentMessageId: 'new-roll',
      onHistoryError: (error) => { throw error },
    })
    const tools = buildAgentTools({ agentApi, executeScript: execute, locale: 'zh-CN', listAssets: async () => [] })
    const createRoll = async (input: unknown) => await tools.create_production_roll!.execute!(
      input, { toolCallId: 'new-roll', messages: [], context: {} },
    ) as { rollId: ProductionRoll['id'] }

    expect(tools.create_production_roll?.metadata).toEqual({ impact: 'write', resource: 'production-roll' })
    const first = await createRoll({ sceneId })
    const inserted = await createRoll({
      sceneId, name: '码头远景', placement: { targetRollId: first.rollId, edge: 'before' },
    })
    expect(inserted).toMatchObject({ episodeId, sceneId, name: '码头远景', order: 0, budgetSec: 15 })
    await expect(createRoll({ sceneId: 'scene_missing' })).rejects.toThrow()
    await expect(createRoll({
      sceneId, placement: { targetRollId: 'proll_missing', edge: 'after' },
    })).rejects.toThrow()

    browser.importBatch((await store.readUpdates(dramaId)).map(({ bytes }) => bytes))
    expect(browser.getProductionRollsByScene(sceneId).map(({ id, order }) => [id, order])).toEqual([
      [inserted.rollId, 0], [first.rollId, 1],
    ])
    const shots = browser.getProductionShotsByRoll(inserted.rollId)
    expect(shots).toMatchObject([{ episodeId, sceneId, rollId: inserted.rollId, order: 0, text: '', durationMs: 5000 }])
    const description = '码头上，镜头落到工牌背面的注销章。听完「昨天才注销的」，留一秒看对方收回手。结束时工牌留在桌上。'
    await expect(execute('create_production_shots', {
      rollId: inserted.rollId, shots: [{ description, durationMs: 15000 }],
    })).resolves.toEqual({ shotIds: [shots[0]!.id] })
    await expect(execute('get_production_rolls_by_scene', { sceneId, rollId: inserted.rollId })).resolves.toMatchObject({
      rolls: [{ rollId: inserted.rollId, shots: [{ id: shots[0]!.id, text: description, durationMs: 15000 }] }],
    })
    await expect(execute('create_production_shots', {
      rollId: inserted.rollId, shots: [{ description: '雾笼罩码头', durationMs: 1500 }],
    })).rejects.toThrow('整数秒')
    await expect(execute('create_production_shots', {
      rollId: inserted.rollId, shots: [{ description: '雾笼罩码头', durationMs: 61000 }],
    })).rejects.toThrow('整数秒')
  })

  test('moves production shots within a roll and preserves their image, references, and timing', async () => {
    const dramaId = 'move-production-shot'
    await registerTestDramas(app, [dramaId])
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const episodeId = createEpisode(draft, { title: '第一集' })
    const heading = draft.getEpisodeBlocks(episodeId)[0]
    if (heading?.type !== 'sceneHeading') throw new Error('missing initial scene')
    const { sceneId } = heading
    const roll = draft.addProductionRoll(sceneId)!
    const otherRoll = draft.addProductionRoll(sceneId)!
    const [placeholder] = draft.getProductionShotsByRoll(roll.id)
    const opening = { ...placeholder!, text: '客轮驶入', durationMs: 4000 }
    const detail: ProductionShot = { ...opening, id: 'pshot_detail', order: 1, text: '船灯亮起', durationMs: 2000 }
    const reaction: ProductionShot = {
      ...opening, id: 'pshot_reaction', order: 2, text: '船员回头', durationMs: 3000,
      imageAssetId: 'asset_reaction', sketchSource: { kind: 'canvas', nodeId: 'pimg_reaction' },
      referenceNodeIds: ['pimg_light'], sourceShotId: 'shot_reaction',
    }
    const [other] = draft.getProductionShotsByRoll(otherRoll.id)
    draft.upsertProductionShots([opening, detail, reaction])
    await store.writeSnapshot(snapshotRowFromSession(draft))
    const browser = await restoreDrama(store, dramaId)

    const agentApi = createInjectAgentApi(app, dramaId)
    const executeScript = createScriptRunner()({
      dramaId, agentApi, locale: 'zh-CN', agentMessageId: 'move-production-shot',
      onHistoryError: (error) => { throw error },
    })
    const tools = buildAgentTools({ agentApi, executeScript, locale: 'zh-CN', listAssets: async () => [] })
    const move = (input: unknown) => tools.move_production_shot!.execute!(
      input, { toolCallId: 'move-production-shot', messages: [], context: {} },
    )
    expect(tools.move_production_shot?.metadata).toEqual({ impact: 'write', resource: 'production-roll' })

    const earlier = { shotId: reaction.id, targetShotId: opening.id, edge: 'before' }
    await expect(move(earlier)).resolves.toEqual({
      shotId: reaction.id, rollId: roll.id, sceneId, moved: true, order: 0,
    })
    await expect(move({ ...earlier, rollId: roll.id })).resolves.toMatchObject({ moved: false, order: 0 })
    await expect(move({ ...earlier, rollId: otherRoll.id })).rejects.toThrow()
    await expect(move({ ...earlier, targetShotId: other!.id })).rejects.toThrow()
    await expect(move({ ...earlier, targetShotId: reaction.id })).rejects.toThrow()
    await expect(move({ ...earlier, targetShotId: 'pshot_missing' })).rejects.toThrow()
    await expect(move({ ...earlier, shotId: 'pshot_missing' })).rejects.toThrow()

    const updates = await store.readUpdates(dramaId)
    expect(updates).toHaveLength(1)
    browser.importBatch(updates.map(({ bytes }) => bytes))
    expect(browser.getProductionShotsByRoll(roll.id)).toEqual([
      { ...reaction, order: 0 }, { ...opening, order: 1 }, { ...detail, order: 2 },
    ])
    expect(browser.getProductionRoll(roll.id)).toEqual(roll)
    expect(browser.getProductionShotsByRoll(otherRoll.id)).toEqual([other])

    await expect(move({ ...earlier, rollId: roll.id, targetShotId: detail.id, edge: 'after' }))
      .resolves.toEqual({ shotId: reaction.id, rollId: roll.id, sceneId, moved: true, order: 2 })
    const reloaded = await restoreDrama(store, dramaId)
    expect(reloaded.getProductionShotsByRoll(roll.id)).toEqual([opening, detail, reaction])
  })

  test('persists sketches selected by the Agent so the browser can sync them', async () => {
    const dramaId = 'import-production-sketches'
    await registerTestDramas(app, [dramaId])
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const episodeId = createEpisode(draft, { title: '第一集' })
    const heading = draft.getEpisodeBlocks(episodeId)[0]
    if (heading?.type !== 'sceneHeading') throw new Error('missing initial scene')
    const { sceneId } = heading
    const otherRoll = draft.addProductionRoll(sceneId)!
    const roll = draft.addProductionRoll(sceneId)!
    const [target] = draft.getProductionShotsByRoll(roll.id)
    const sourceShotId = createId('shot') as Shot['id']
    draft.upsertShot({ id: sourceShotId, episodeId, sceneId, order: 0, description: '雾笼罩码头',
      assetId: 'asset_dock', createdAt: 1 })
    await store.writeSnapshot(snapshotRowFromSession(draft))
    const browser = await restoreDrama(store, dramaId)

    const agentApi = createInjectAgentApi(app, dramaId)
    const executeScript = createScriptRunner()({
      dramaId, agentApi, locale: 'zh-CN', agentMessageId: 'import-sketches',
      onHistoryError: (error) => { throw error },
    })
    const tools = buildAgentTools({ agentApi, executeScript, locale: 'zh-CN', listAssets: async () => [] })
    const tool = tools.import_production_sketches!
    expect(tool.metadata).toEqual({ impact: 'write', resource: 'production-roll' })
    await expect(tool.execute!({
      rollId: roll.id,
      sketches: [{ sourceShotId, productionShotId: target!.id }],
    }, { toolCallId: 'import-sketches', messages: [], context: {} })).resolves.toEqual({
      rollId: roll.id, shotIds: [target!.id],
    })

    browser.importBatch((await store.readUpdates(dramaId)).map(({ bytes }) => bytes))
    const [imageNode] = browser.getProductionRoll(roll.id)?.imageNodes ?? []
    expect(imageNode).toMatchObject({ imageAssetId: 'asset_dock' })
    expect(browser.getProductionShotsByRoll(roll.id)).toMatchObject([
      { id: target!.id, text: '雾笼罩码头', sourceShotId, referenceFrameNodeIds: [imageNode?.id] },
    ])
    expect(browser.getProductionShotsByRoll(otherRoll.id)).toEqual(draft.getProductionShotsByRoll(otherRoll.id))
  })

  test('requires a separate user turn before replacing an existing production sketch in chat', async () => {
    const dramaId = 'replace-production-sketch-chat'
    await registerTestDramas(app, [dramaId])
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const episodeId = createEpisode(draft, { title: '第一集' })
    const heading = draft.getEpisodeBlocks(episodeId)[0]
    if (heading?.type !== 'sceneHeading') throw new Error('missing initial scene')
    const { sceneId } = heading
    const roll = draft.addProductionRoll(sceneId)!
    const [blank] = draft.getProductionShotsByRoll(roll.id)
    const target = { ...blank!, text: '已有提示词', imageAssetId: 'asset_original' }
    draft.upsertProductionShot(target)
    const sourceShotId = createId('shot') as Shot['id']
    draft.upsertShot({
      id: sourceShotId, episodeId, sceneId, order: 0, description: '雾笼罩码头',
      assetId: 'asset_new_sketch', createdAt: 1,
    })
    await store.writeSnapshot(snapshotRowFromSession(draft))
    replacementInput = { rollId: roll.id, sketches: [{ sourceShotId, productionShotId: target.id }] }

    const base = `/api/dramas/${dramaId}/agent`
    const { session } = (await app.inject({ method: 'POST', url: `${base}/sessions`, payload: {} })).json()
    const chat = (id: string, text: string) => app.inject({
      method: 'POST', url: `${base}/chat`,
      payload: { sessionId: session.id, messages: [{ id, role: 'user', parts: [{ type: 'text', text }] }] },
    })
    const request = await chat('request-replacement', '用新草图替换分镜图')
    expect(request.body.match(/"status":"confirmation_required"/g)).toHaveLength(2)
    expect(request.body).toContain('是否替换这张分镜图？')
    expect(await store.readUpdates(dramaId)).toEqual([])

    const confirmation = await chat('confirm-replacement', '确认替换分镜图')
    expect(confirmation.body).not.toContain('confirmation_required')
    const restored = await restoreDrama(store, dramaId)
    const [imageNode] = restored.getProductionRoll(roll.id)?.imageNodes ?? []
    expect(imageNode).toMatchObject({ imageAssetId: 'asset_new_sketch' })
    expect(restored.getProductionShot(target.id)).toEqual({
      ...blank, text: target.text, sourceShotId, referenceFrameNodeIds: [imageNode?.id],
    })
  })

  test('creates an episode that the browser can sync and the Agent can write into', async () => {
    const dramaId = 'create-episode'
    await registerTestDramas(app, [dramaId])
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const firstEpisodeId = createEpisode(draft, { title: '第一集' })
    await store.writeSnapshot(snapshotRowFromSession(draft))
    const browser = await restoreDrama(store, dramaId)

    const agentApi = createInjectAgentApi(app, dramaId)
    const execute = createScriptRunner()({
      dramaId, agentApi, locale: 'zh-CN', agentMessageId: 'new-episode',
      onHistoryError: (error) => { throw error },
    })
    const tools = buildAgentTools({ agentApi, executeScript: execute, locale: 'zh-CN', listAssets: async () => [] })
    const created = await tools.create_episode!.execute!(
      { title: '  第二集  ' }, { toolCallId: 'new-episode', messages: [], context: {} },
    ) as { episodeId: EpisodeId; title: string }

    expect(created).toEqual({ episodeId: expect.any(String), title: '第二集' })
    expect(await execute('read_script', { episodeId: created.episodeId })).toMatchObject({
      episodes: [{
        ...created,
        scenes: [{ sceneId: expect.any(String), blocks: [expect.objectContaining({ type: 'action', text: '' })] }],
      }],
    })
    const scene = await execute('create_scene', {
      episodeId: created.episodeId, intExt: 'INT', timeOfDay: '夜',
    }) as { sceneId: string }
    browser.importBatch((await store.readUpdates(dramaId)).map(({ bytes }) => bytes))
    expect(browser.getEpisodeIds()).toEqual([firstEpisodeId, created.episodeId])
    expect(browser.getEpisodeTitle(created.episodeId)).toBe('第二集')
    expect(browser.getEpisodeBlocks(created.episodeId).filter((block) => block.type === 'sceneHeading')).toEqual([
      expect.objectContaining({ type: 'sceneHeading', sceneId: scene.sceneId }),
    ])
    const history = await app.inject({ url: `/api/dramas/${dramaId}/history/batches?episodeId=${created.episodeId}` })
    expect(history.json().batches).toEqual([expect.objectContaining({ toolName: 'create_scene' })])
  })

  test('does not add another episode to a film', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'Film', medium: 'film' } })
    expect(response.statusCode).toBe(201)
    const { id: dramaId } = response.json()
    const execute = createScriptRunner()({
      dramaId,
      agentApi: createInjectAgentApi(app, dramaId),
      locale: 'en',
      agentMessageId: 'film-episode',
      onHistoryError: (error) => { throw error },
    })
    await expect(execute('create_episode', { title: 'Episode 2' }))
      .rejects.toThrow('Film projects do not support adding, updating, or deleting episodes.')
    await expect(execute('update_episode', { episodeId: 'episode_1', title: 'Renamed' }))
      .rejects.toThrow('Film projects do not support adding, updating, or deleting episodes.')
    await expect(execute('delete_episode', { episodeId: 'episode_1' }))
      .rejects.toThrow('Film projects do not support adding, updating, or deleting episodes.')
    await expect(execute('read_episode_outlines', {}))
      .rejects.toThrow('Film projects do not have episode outlines.')
    await expect(execute('update_episode_outline', { episodeId: 'episode_1', synopsis: 'Outline' }))
      .rejects.toThrow('Film projects do not have episode outlines.')
    await expect(execute('delete_episode_outline', { episodeId: 'episode_1' }))
      .rejects.toThrow('Film projects do not have episode outlines.')
    expect(await scriptStore(dramaId).readUpdates(dramaId)).toEqual([])
  })

  test('renames and deletes episodes, clears the deleted outline, and leaves no block history', async () => {
    const dramaId = 'edit-episodes'
    await registerTestDramas(app, [dramaId])
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const first = createEpisode(draft, { title: '第一集' })
    const second = createEpisode(draft, { title: '第二集' })
    const third = createEpisode(draft, { title: '第三集' })
    await store.writeSnapshot(snapshotRowFromSession(draft))
    await app.inject({
      method: 'PUT',
      url: `/api/dramas/${dramaId}/episode-outlines/${second}`,
      payload: { synopsis: '旧梗概', durationMinutes: null },
    })

    const agentApi = createInjectAgentApi(app, dramaId)
    const execute = createScriptRunner()({
      dramaId, agentApi, locale: 'zh-CN', agentMessageId: 'edit-episodes',
      onHistoryError: (error) => { throw error },
    })
    const browser = await restoreDrama(store, dramaId)

    await expect(execute('update_episode', { episodeId: second, title: '  第二集·改  ' }))
      .resolves.toEqual({ episodeId: second, title: '第二集·改' })
    await expect(execute('delete_episode', { episodeId: second }))
      .resolves.toEqual({ episodeId: second, title: '第二集·改', deleted: true })

    browser.importBatch((await store.readUpdates(dramaId)).map(({ bytes }) => bytes))
    expect(browser.getEpisodeIds()).toEqual([first, third])
    expect((await app.inject({ url: `/api/dramas/${dramaId}/episode-outlines` })).json().outlines).toEqual([])
    expect((await app.inject({ url: `/api/dramas/${dramaId}/history/batches?episodeId=${second}` })).json().batches).toEqual([])

    await execute('delete_episode', { episodeId: first })
    await expect(execute('delete_episode', { episodeId: third }))
      .rejects.toThrow('不能删除最后一集。')
    await expect(execute('update_episode', { episodeId: 'episode_missing', title: 'Missing' }))
      .rejects.toThrow('找不到该剧集，请先用 read_script 确认 episodeId。')
  })

  test('reads, updates, and clears an episode outline without touching the screenplay', async () => {
    const dramaId = 'outline-episodes'
    await registerTestDramas(app, [dramaId])
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const first = createEpisode(draft, { title: '第一集' })
    const second = createEpisode(draft, { title: '第二集' })
    await store.writeSnapshot(snapshotRowFromSession(draft))
    await app.inject({
      method: 'PUT',
      url: `/api/dramas/${dramaId}/episode-outlines/${second}`,
      payload: { synopsis: '旧梗概', durationMinutes: 40 },
    })

    const agentApi = createInjectAgentApi(app, dramaId)
    const execute = createScriptRunner()({
      dramaId, agentApi, locale: 'zh-CN', agentMessageId: 'outline-episodes',
      onHistoryError: (error) => { throw error },
    })

    expect(await execute('read_episode_outlines', {})).toEqual({
      outlines: [
        { episodeId: first, title: '第一集', synopsis: '', durationMinutes: null, updatedAt: null },
        { episodeId: second, title: '第二集', synopsis: '旧梗概', durationMinutes: 40, updatedAt: expect.any(Number) },
      ],
    })
    await expect(execute('update_episode_outline', {
      episodeId: second, synopsis: '新梗概', durationMinutes: 45,
    })).resolves.toEqual({
      episodeId: second, title: '第二集', synopsis: '新梗概', durationMinutes: 45, updated: true,
    })
    await expect(execute('update_episode_outline', {
      episodeId: second, synopsis: '新梗概（保留时长）',
    })).resolves.toMatchObject({ durationMinutes: 45 })
    await execute('update_episode', { episodeId: second, title: '第二集·改' })

    expect(await execute('read_episode_outlines', { episodeId: second })).toEqual({
      outlines: [{
        episodeId: second,
        title: '第二集·改',
        synopsis: '新梗概（保留时长）',
        durationMinutes: 45,
        updatedAt: expect.any(Number),
      }],
    })
    expect((await app.inject({ url: `/api/dramas/${dramaId}/history/batches?episodeId=${second}` })).json().batches).toEqual([])

    await expect(execute('delete_episode_outline', { episodeId: second })).resolves.toEqual({
      episodeId: second, title: '第二集·改', deleted: true,
    })
    expect(await execute('read_episode_outlines', { episodeId: second })).toEqual({
      outlines: [{ episodeId: second, title: '第二集·改', synopsis: '', durationMinutes: null, updatedAt: null }],
    })
    await expect(execute('delete_episode_outline', { episodeId: first })).resolves.toEqual({
      episodeId: first, title: '第一集', deleted: false,
    })
    await expect(execute('update_episode_outline', { episodeId: 'episode_missing', synopsis: 'Missing' }))
      .rejects.toThrow('找不到该剧集，请先用 read_script 确认 episodeId。')
    await expect(execute('read_episode_outlines', { episodeId: 'episode_missing' }))
      .rejects.toThrow('找不到该剧集，请先用 read_script 确认 episodeId。')
  })

  test('chat writes a scene, reads it back in the same turn and persists it via doc sync', async () => {
    const store = scriptStore(WS)
    const draft = createDramaSession({ dramaId: WS, episodes: {} })
    episodeId = createEpisode(draft, { title: '第一集' })
    const persistence = attachPersistence(draft, store)
    await persistence.flush()
    persistence.dispose()
    const browser = await restoreDrama(store, WS)
    const initialHeading = browser.getEpisodeBlocks(episodeId as never)[0]
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '创建仓库场景' }] }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain('read_script')
    expect(res.body).toContain('新仓库')
    expect(res.body).toContain('查询完成')
    const updates = await store.readUpdates(WS)
    browser.importBatch(updates.map(({ bytes }) => bytes))
    expect(browser.getEpisodeBlocks(episodeId as never).filter((block) => block.type === 'sceneHeading')).toEqual([
      expect.objectContaining({ blockId: initialHeading?.blockId, text: expect.stringContaining('新仓库') }),
    ])
    expect((await app.inject({ url: `/api/dramas/${WS}/sets` })).json().sets).toEqual([
      expect.objectContaining({ name: '新仓库' }),
    ])
    const history = (await app.inject({ url: `/api/dramas/${WS}/history/batches?episodeId=${episodeId}` })).json().batches
    const assistantId = /"type":"start","messageId":"([^"]+)"/.exec(res.body)?.[1]
    expect(assistantId).toBeTruthy()
    expect(history).toEqual([expect.objectContaining({ agentMessageId: assistantId, source: 'agent', toolName: 'create_scene' })])
    const saved = await app.inject({ url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages` })
    expect(saved.json().messages.at(-1)).toMatchObject({
      id: assistantId,
      parts: expect.arrayContaining([
        expect.objectContaining({ type: 'tool-create_scene', state: 'output-available' }),
        expect.objectContaining({ type: 'tool-read_script', state: 'output-available' }),
      ]),
    })
  })

  test('interactive chat can load the bundled skill and persist a video node', async () => {
    const created = await app.inject({
      method: 'POST', url: '/api/dramas', payload: { name: '末班渡轮', medium: 'interactive' },
    })
    expect(created.statusCode).toBe(201)
    const dramaId = created.json().id as string
    const store = scriptStore(dramaId)
    const draft = await restoreDrama(store, dramaId)
    interactiveFlowId = draft.getInteractiveProject()!.flows[0]!.id
    const session = (await app.inject({ method: 'POST', url: `/api/dramas/${dramaId}/agent/sessions`, payload: {} })).json().session
    const chat = await app.inject({
      method: 'POST', url: `/api/dramas/${dramaId}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'ferry', role: 'user', parts: [{ type: 'text', text: '在剧情流程中新增码头节点' }] }] },
    })
    expect(chat.statusCode).toBe(200)
    const transcript = await app.inject({ url: `/api/dramas/${dramaId}/agent/sessions/${session.id}/messages` })
    expect(transcript.json().messages.at(-1).parts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'tool-load_agent_skill',
        output: expect.objectContaining({
          skillId: 'interactive-film', version: '1.5.0', content: expect.stringContaining('prepare_interactive_trial'),
        }),
      }),
      expect.objectContaining({ type: 'tool-create_interactive_node', state: 'output-available' }),
    ]))
    const updated = await restoreDrama(store, dramaId)
    expect(updated.getInteractiveProject()?.flows[0]?.nodes).toMatchObject([
      { name: '码头', media: { kind: 'video' }, sceneId: expect.any(String) },
    ])

    const execute = createScriptRunner()({
      dramaId, agentApi: createInjectAgentApi(app, dramaId), locale: 'zh-CN', agentMessageId: 'cross-flow',
      onHistoryError: (error) => { throw error },
    })
    const { flowId } = await execute('create_interactive_flow', { name: '仓库' }) as { flowId: string }
    const original = updated.getInteractiveProject()!.flows[0]!.nodes[0]!
    const jumpTarget = { flowId: interactiveFlowId, nodeId: original.id }
    const jump = await execute('create_interactive_node', { flowId, jumpTarget }) as { flowId: string; nodeId: string }
    expect(jump).toMatchObject({ flowId, jumpTarget, name: '码头' })
    const restored = await restoreDrama(store, dramaId)
    expect(restored.getInteractiveProject()?.flows.find(({ id }) => id === flowId)?.nodes)
      .toMatchObject([{ jumpTarget, name: '码头' }])
    expect(restored.getEpisodeBlocks('script')).toEqual(updated.getEpisodeBlocks('script'))

    const jumpRef = { flowId: jump.flowId, nodeId: jump.nodeId }
    const { nodeId } = await execute('create_interactive_node', { flowId, name: '仓库入口' }) as { nodeId: string }
    const entry = { flowId, nodeId }
    await execute('set_interactive_entry', { ref: entry })
    await execute('upsert_interactive_edge', { from: entry, to: jumpRef, kind: 'continue', label: '去码头' })
    const { nodeId: sideDoorId } = await execute('create_interactive_node', {
      flowId: interactiveFlowId, name: '侧门',
    }) as { nodeId: string }
    const sideDoor = { flowId: interactiveFlowId, nodeId: sideDoorId }
    await execute('update_interactive_node', { ref: jumpRef, jumpTarget: sideDoor })
    const tools = buildAgentTools({
      agentApi: createInjectAgentApi(app, dramaId), executeScript: execute, interactive: true,
      locale: 'zh-CN', listAssets: async () => [],
    })
    const trial = tools.prepare_interactive_trial
    expect(trial?.execute).toBeTypeOf('function')
    const updatesBeforeTrial = await store.updateCount(dramaId)
    await expect(trial!.execute!(
      { ref: jumpRef },
      { toolCallId: 'trial', messages: [], context: {} },
    )).resolves.toEqual({
      startAt: sideDoor, name: '侧门',
      href: `#/dramas/${dramaId}/script?${new URLSearchParams({ flow: sideDoor.flowId, node: sideDoor.nodeId, trial: '1' })}`,
    })
    expect(await store.updateCount(dramaId)).toBe(updatesBeforeTrial)
    const graph = (await restoreDrama(store, dramaId)).getInteractiveProject()
    expect(graph?.entry).toEqual(entry)
    expect(graph?.flows.find(({ id }) => id === flowId)?.edges).toMatchObject([{ from: entry, to: jumpRef }])
  })

  test('saves a draw challenge, preserves its result route on edits, and can clear that route', async () => {
    const created = await app.inject({
      method: 'POST', url: '/api/dramas', payload: { name: '抽牌测试', medium: 'interactive' },
    })
    const dramaId = created.json().id as string
    const agentApi = createInjectAgentApi(app, dramaId)
    const read = () => restoreDrama(agentApi.scriptStore, dramaId).then((session) => session.getInteractiveProject()!)
    const { id: flowId } = (await read()).flows[0]!
    const execute = createScriptRunner()({
      dramaId, agentApi, locale: 'en', agentMessageId: 'draw',
      listAssets: async ({ id }) => id === 'card-image'
        ? [{ id, type: 'prop_image', mimeType: 'image/png', width: 16, height: 16, createdAt: 1, url: '/image' }]
        : [],
      onHistoryError: (error) => { throw error },
    })
    const createNode = async (name: string) => {
      const { nodeId } = await execute('create_interactive_node', { flowId, name }) as { nodeId: string }
      return { flowId, nodeId }
    }
    const ref = await createNode('卡匣')
    const fallback = await createNode('大厅')
    const target = await createNode('侧门')
    const { id: variableId } = await execute('upsert_interactive_variable', {
      flowId: null, name: '钥匙', type: 'boolean', initial: false,
    }) as { id: string }
    const challenge = {
      id: 'cards', kind: 'draw', label: '抽一张牌', openAtMs: 0, fixedOutcomeId: 'key',
      outcomes: [
        { id: 'key', label: '钥匙', weight: 1, imageRef: 'card-image', effects: [{ variableId, operation: 'set', value: true }] },
        { id: 'moon', label: '月亮', weight: 1 },
      ],
    }
    await execute('upsert_interactive_edge', { from: ref, to: fallback, kind: 'continue' })
    await expect(execute('update_interactive_node', { ref, patch: { interactionTemplate: 'draw', challenge } }))
      .resolves.toMatchObject({ interactionTemplate: 'draw', challenge })
    const result = { kind: 'draw', outcomeId: 'key' }
    const receipt = await execute('set_interactive_result_target', { ref, result, target }) as { edgeId: string }
    expect(receipt).toMatchObject({ ref, result, target, edgeId: expect.any(String) })
    await expect(execute('set_interactive_result_target', { ref, result, target: fallback }))
      .resolves.toMatchObject({ edgeId: receipt.edgeId, target: fallback })
    await expect(execute('set_interactive_result_target', { ref, result: { kind: 'draw-incomplete' }, target }))
      .rejects.toThrow('requires completion')
    await expect(execute('set_interactive_result_target', { ref, result: { kind: 'draw', outcomeId: 'unknown' }, target }))
      .rejects.toThrow('not found')
    await expect(execute('update_interactive_node', {
      ref, patch: { challenge: { ...challenge, outcomes: [{ ...challenge.outcomes[0], imageRef: 'unavailable' }] } },
    })).rejects.toThrow('unavailable')
    await expect(execute('update_interactive_node', {
      ref, patch: { challenge: { ...challenge, outcomes: [{ ...challenge.outcomes[0], resultEdgeId: 'unavailable' }] } },
    })).rejects.toThrow('unavailable')

    const { fixedOutcomeId: _fixed, ...randomDraw } = challenge
    await execute('update_interactive_node', { ref, patch: { challenge: { ...randomDraw, allowIncomplete: true, timeoutMs: 1500 } } })
    const incomplete = { kind: 'draw-incomplete' }
    const incompleteReceipt = await execute('set_interactive_result_target', { ref, result: incomplete, target }) as { edgeId: string }
    const [saved] = (await read()).flows
    expect(saved?.edges).toContainEqual(expect.objectContaining({ id: receipt.edgeId, kind: 'result', to: fallback }))
    expect(saved?.nodes.find(({ id }) => id === ref.nodeId)?.challenge).toMatchObject({
      ...randomDraw, allowIncomplete: true, timeoutMs: 1500, incompleteResultEdgeId: incompleteReceipt.edgeId,
      outcomes: [{ ...challenge.outcomes[0], resultEdgeId: receipt.edgeId }, { ...challenge.outcomes[1] }],
    })
    await expect(execute('set_interactive_result_target', { ref, result, target: null }))
      .resolves.toMatchObject({ edgeId: null, target: null })
    await execute('update_interactive_node', { ref, patch: { challenge: randomDraw } })
    const [latest] = (await read()).flows
    expect(latest?.edges.map(({ kind }) => kind)).toEqual(['continue'])
    expect(latest?.nodes.find(({ id }) => id === ref.nodeId)?.challenge).toEqual(randomDraw)
  })

  test('saves phone responses with audio, effects, and an independent target', async () => {
    const created = await app.inject({
      method: 'POST', url: '/api/dramas', payload: { name: '来电测试', medium: 'interactive' },
    })
    const dramaId = created.json().id as string
    const agentApi = createInjectAgentApi(app, dramaId)
    const read = () => restoreDrama(agentApi.scriptStore, dramaId).then((session) => session.getInteractiveProject()!)
    const { id: flowId } = (await read()).flows[0]!
    const execute = createScriptRunner()({
      dramaId, agentApi, locale: 'en', agentMessageId: 'phone',
      listAssets: async ({ id }) => id?.startsWith('audio-')
        ? [{ id, type: 'reference_audio', mimeType: 'audio/mpeg', width: null, height: null, createdAt: 1, url: '/audio' }]
        : [],
      onHistoryError: (error) => { throw error },
    })
    const createNode = async (name: string) => {
      const { nodeId } = await execute('create_interactive_node', { flowId, name }) as { nodeId: string }
      return { flowId, nodeId }
    }
    const ref = await createNode('电话')
    const fallback = await createNode('继续等待')
    const target = await createNode('去停车场')
    const { id: variableId } = await execute('upsert_interactive_variable', {
      flowId, name: '已接听', type: 'boolean', initial: false,
    }) as { id: string }
    const effects = [{ variableId, operation: 'set', value: true }]
    const followUp = {
      introAudioRef: 'audio-intro', prompt: '怎么回应？',
      options: [{ id: 'parking', label: '我去停车场', audioRef: 'audio-reply', effects }],
    }
    const { id: edgeId } = await execute('upsert_interactive_edge', {
      from: ref, to: fallback, kind: 'choice', label: '接听', followUp, onAcceptEffects: effects,
    }) as { id: string }
    const result = { kind: 'response', edgeId, optionId: 'parking' }
    await expect(execute('set_interactive_result_target', { ref: fallback, result, target })).rejects.toThrow(/does not belong/)
    const { edgeId: resultEdgeId } = await execute('set_interactive_result_target', { ref, result, target }) as { edgeId: string }
    await expect(execute('upsert_interactive_edge', {
      from: ref, edgeId, followUp: { ...followUp, introAudioRef: 'missing-audio' },
    })).rejects.toThrow('missing-audio')
    const [saved] = (await read()).flows
    expect(saved?.edges).toEqual([
      expect.objectContaining({
        id: edgeId, onAcceptEffects: effects,
        followUp: { ...followUp, options: [{ ...followUp.options[0], resultEdgeId }] },
      }),
      expect.objectContaining({ id: resultEdgeId, kind: 'result', to: target }),
    ])
  })

  test('the production shot tool persists new text and mentions in place', async () => {
    const dramaId = 'production-shot-edit'
    await registerTestDramas(app, [dramaId])
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const episodeId = createEpisode(draft, { title: '第一集' })
    const sceneId = draft.getEpisodeBlocks(episodeId).find((block) => block.type === 'sceneHeading')!.sceneId
    const rollId = 'proll_edit' as ProductionRoll['id']
    draft.upsertProductionRoll({ id: rollId, episodeId, sceneId, order: 0, createdAt: 1 })
    const firstShot: ProductionShot = {
      id: 'pshot_first' as ProductionShot['id'], episodeId, sceneId, rollId, order: 0,
      text: '仓库全景', durationMs: 2000, createdAt: 1,
    }
    const characterId = 'character_linxiao' as Character['id']
    const targetShot: ProductionShot = {
      id: 'pshot_target' as ProductionShot['id'], episodeId, sceneId, rollId, order: 1,
      text: ' 望向门口', mentions: [{ characterId, index: 0 }], durationMs: 3500,
      imageAssetId: 'production-image', sourceShotId: 'shot_source' as ProductionShot['sourceShotId'], createdAt: 2,
    }
    draft.upsertProductionShot(firstShot)
    draft.upsertProductionShot(targetShot)
    await store.writeSnapshot(snapshotRowFromSession(draft))

    const agentApi = createInjectAgentApi(app, dramaId)
    expect(await agentApi.upsertCharacter({ id: characterId, name: '林萧', color: 'amber', createdAt: 1 }))
      .toMatchObject({ ok: true })
    const executeScript = createScriptRunner()({
      dramaId, agentApi, locale: 'zh-CN', agentMessageId: 'production-shot-edit',
      onHistoryError: (error) => { throw error },
    })
    const tools = buildAgentTools({ agentApi, executeScript, locale: 'zh-CN', listAssets: async () => [] })
    const update = tools.update_production_shot?.execute
    expect(update).toBeTypeOf('function')
    await expect(update!(
      { shotId: targetShot.id, description: '特写：@林萧 握紧门把手' },
      { toolCallId: 'edit-shot', messages: [], context: {} },
    )).resolves.toEqual({ updated: true, shotId: targetShot.id })

    const restored = await restoreDrama(store, dramaId)
    expect(restored.getProductionShotsByRoll(rollId)).toEqual([
      firstShot,
      { ...targetShot, text: '特写： 握紧门把手', mentions: [{ characterId, index: 3 }] },
    ])
  })

  test('Agent binds and reads a 3D still separately from each shot’s rendered image', async () => {
    const dramaId = 'shot-stage-references'
    const otherDrama = 'shot-stage-references-other'
    await registerTestDramas(app, [dramaId, otherDrama])
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
    const saveImage = (project: string) => storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: project, type: 'production_image', mimeType: 'image/png', buffer: png,
    })
    const stage = await saveImage(dramaId)
    const rendered = await saveImage(dramaId)
    const foreign = await saveImage(otherDrama)
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const episodeId = createEpisode(draft, { title: '第一集' })
    const sceneId = draft.getEpisodeBlocks(episodeId).find((block) => block.type === 'sceneHeading')!.sceneId
    const roll = draft.addProductionRoll(sceneId)!
    const production = draft.getProductionShotsByRoll(roll.id)[0]!
    const shotId = createId('shot') as Shot['id']
    draft.upsertShot({ id: shotId, episodeId, sceneId, order: 0, description: '门口全景', assetId: rendered.assetId, createdAt: 1 })
    draft.upsertProductionShot({ ...production, imageAssetId: rendered.assetId })
    await store.writeSnapshot(snapshotRowFromSession(draft))

    const agentApi = createInjectAgentApi(app, dramaId)
    const listAssets = createAssetCatalog(app.db, dramaId, LOCAL_USER_ID)
    const execute = createScriptRunner()({
      dramaId, agentApi, listAssets, locale: 'zh-CN', agentMessageId: 'stage-reference',
      onHistoryError: (error) => { throw error },
    })
    const tools = buildAgentTools({ agentApi, listAssets, executeScript: execute, locale: 'zh-CN' })
    const run = (name: string, input: unknown) =>
      tools[name]!.execute!(input as never, { toolCallId: name, messages: [], context: {} })
    const signal = new AbortController().signal
    const target = await execute('attach_production_stage', { rollId: roll.id, stage: { id: 'stage_3d', name: '棚内' }, signal })
    await execute('append_production_stage_export', { target, kind: 'image', assetId: stage.assetId, name: '机位 A', signal })
    const vision = createAssetImageTurn(agentApi, 'zh-CN', { supportedMediaTypes: ['image/png'] })
    await expect(vision.tool.execute!({ assetId: stage.assetId }, { toolCallId: 'still', messages: [], context: {} }))
      .resolves.toMatchObject({ assetId: stage.assetId, mimeType: 'image/png', width: 1, height: 1 })
    await expect(run('update_storyboard_shot', { shotId, stageReferenceAssetId: foreign.assetId })).rejects.toThrow(/当前剧目/)
    await run('update_storyboard_shot', { shotId, stageReferenceAssetId: stage.assetId })
    await run('update_production_shot', { shotId: production.id, stageReferenceAssetId: stage.assetId, openingImageSource: 'stage' })
    await expect(run('get_shots_by_scene', { sceneId })).resolves.toMatchObject({
      shots: [{ id: shotId, stageReferenceAssetId: stage.assetId, assetId: rendered.assetId }],
    })
    const inspect = () => run('get_production_rolls_by_scene', { sceneId, rollId: roll.id })
    await expect(inspect()).resolves.toMatchObject({
      rolls: [{
        stageStills: [{ sceneId: 'stage_3d', assetId: stage.assetId, name: '机位 A' }],
        shots: [{ stageReferenceAssetId: stage.assetId, renderedImageAssetId: rendered.assetId, openingImageAssetId: stage.assetId, orderedFrameAssetIds: [stage.assetId] }],
      }],
    })
    await run('update_production_shot', { shotId: production.id, openingImageSource: 'rendered' })
    await expect(inspect()).resolves.toMatchObject({
      rolls: [{ shots: [{ stageReferenceAssetId: stage.assetId, openingImageAssetId: rendered.assetId }] }],
    })
    await run('update_production_shot', { shotId: production.id, stageReferenceAssetId: null })
    await expect(inspect()).resolves.not.toHaveProperty('rolls.0.shots.0.stageReferenceAssetId')
    await expect(inspect()).resolves.toMatchObject({ rolls: [{ shots: [{ openingImageAssetId: rendered.assetId }] }] })
  })

  test('an Agent command persists the recovery operations its update depends on', async () => {
    const dramaId = 'legacy-script'
    await registerTestDramas(app, [dramaId])
    const store = scriptStore(dramaId)
    const draft = createDramaSession({ dramaId, episodes: {} })
    const episode = createEpisode(draft, { title: 'Legacy script' })
    const source = createDramaSession(draft.exportSnapshot())
    const snapshot = snapshotRowFromSession(source)
    await store.writeSnapshot(snapshot)
    const heading = source.getEpisodeBlocks(episode).find((block) => block.type === 'sceneHeading')!
    const { doc } = source.getEditorBinding(episode)
    const script = doc.getMap(`script:${episode}`)
    const children = script.get('children') as ReturnType<typeof doc.getList>
    const node = children.get(0) as ReturnType<typeof doc.getMap>
    const attributes = node.get('attributes') as ReturnType<typeof doc.getMap>
    attributes.delete('blockId')
    await store.appendUpdates(dramaId, [
      { dramaId, sequence: 0, bytes: source.exportUpdateFrom(snapshot.version), createdAt: Date.now() },
    ])
    const browser = await restoreDrama(store, dramaId)
    const recoveredBlockId = browser.getEpisodeBlocks(episode)[0]!.blockId

    const execute = createScriptRunner()({
      dramaId,
      agentApi: createInjectAgentApi(app, dramaId),
      locale: 'en',
      agentMessageId: 'repair-test',
      onHistoryError: (error) => { throw error },
    })
    await execute('set_scene_omitted', { sceneId: heading.sceneId, omitted: true })

    const restored = await restoreDrama(store, dramaId)
    expect(restored.getScene(heading.sceneId)?.omitted).toBe(true)
    expect(restored.getEpisodeBlocks(episode)[0]?.blockId).toBe(recoveredBlockId)
    expect(restored.restoreWarnings).toEqual([])
  })
})
