import { describe, expect, test } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { attachPersistence, createDramaSession, createEpisode, createHttpDramaStore, restoreDrama, snapshotRowFromSession } from '@dreamloom/script-core'
import type { Character, ProductionRoll, ProductionShot } from '@dreamloom/script-core'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll } from 'vitest'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { createScriptRunner } from '@dreamloom/agent-runtime/agent/script-runner'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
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
    for (const name of ['read_script', 'create_scene', 'append_blocks', 'update_block', 'update_block_range', 'delete_block', 'create_character_cue', 'set_scene_omitted', 'move_block', 'get_shots_by_scene', 'create_storyboard_shots', 'get_production_rolls_by_scene', 'create_production_shots', 'update_production_shot', 'delete_production_shot', 'update_storyboard_shot', 'delete_storyboard_shot', 'delete_storyboard_shots']) {
      expect(tools[name], name).toBeDefined()
      expect(tools[name]?.execute, name).toBeTypeOf('function')
    }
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
})

describe('server script tools in chat', () => {
  let app: FastifyInstance
  let tmp: string
  let episodeId: string

  function orchestratingProvider(): AgentLlmProvider {
    return {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            const toolResults = options.prompt.filter((message) => message.role === 'tool').length
            const finish = (unified: 'stop' | 'tool-calls') =>
              ({
                type: 'finish',
                finishReason: { unified, raw: unified },
                usage: {
                  inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                  outputTokens: { total: 3, text: undefined, reasoning: undefined },
                },
              }) as const
            const chunks: V3StreamPart[] = toolResults >= 2
              ? [
                  { type: 'text-start', id: 't1' },
                  { type: 'text-delta', id: 't1', delta: '查询完成' },
                  { type: 'text-end', id: 't1' },
                  finish('stop'),
                ]
              : [
                  toolResults === 0
                    ? { type: 'tool-call', toolCallId: 'tc1', toolName: 'create_scene', input: JSON.stringify({
                        episodeId, intExt: 'INT', timeOfDay: '夜', set: '新仓库',
                      }) }
                    : { type: 'tool-call', toolCallId: 'tc2', toolName: 'read_script', input: '{}' },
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
