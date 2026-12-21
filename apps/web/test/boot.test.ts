// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asSchema } from 'ai'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { createEpisode, INTERACTIVE_SCRIPT_ID, updateBlockText } from '@dreamloom/script-core'
import type { DramaMedium, DramaPrimaryLanguage, EpisodeId } from '@dreamloom/script-core'
import i18next from 'i18next'
import type { TFunction } from 'i18next'
import { createAgentRuntime } from '@dreamloom/agent-runtime'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createAssetCatalog } from '@dreamloom/server/src/agent/asset-catalog.js'
import { LOCAL_USER_ID } from '@dreamloom/server/src/identity.js'
import { storeAsset } from '@dreamloom/server/src/storage/assets.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
import { registerDrama } from '@dreamloom/server/src/tenancy.js'
import { createScriptRunner } from '@dreamloom/agent-runtime/agent/script-runner'
import { createInjectAgentApi } from '@dreamloom/server/src/agent/tools/api.js'
import { bootApp } from '../src/boot.js'
import { en } from '../src/i18n/locales/en.js'
import { ja } from '../src/i18n/locales/ja.js'
import { ru } from '../src/i18n/locales/ru.js'
import { zhCN } from '../src/i18n/locales/zh-CN.js'

/** Boots an explicitly registered, empty script without applying any fixture data. */

let app: FastifyInstance
let dataDir: string
let origin: string
let dramaId = ''

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'dreamloom-boot-test-'))
  app = await buildServer({
    dbPath: join(dataDir, 'app.db'),
    assetStorage: createLocalObjectStorage(join(dataDir, 'assets')),
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address()
  if (address === null || typeof address === 'string') throw new Error('no address')
  origin = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await app.close()
  rmSync(dataDir, { recursive: true, force: true })
})

/** bootApp uses relative `/api` URLs; node fetch needs them absolutized. */
const apiFetch: typeof fetch = (input, init) =>
  fetch(new URL(String(input), origin), init as RequestInit)

/** Simulates the crash window: doc writes pass, entity writes fail. */
const entityKillingFetch: typeof fetch = (input, init) => {
  const url = String(input)
  const method = (init?.method ?? 'GET').toUpperCase()
  const isEntityWrite =
    method !== 'GET' && (url.includes('/characters') || url.includes('/sets'))
  if (isEntityWrite) return Promise.resolve(new Response('boom', { status: 500 }))
  return apiFetch(input, init)
}

async function serverCharacters(): Promise<{ characters: { name: string }[] }> {
  const res = await fetch(`${origin}/api/dramas/${dramaId}/characters`)
  return (await res.json()) as { characters: { name: string }[] }
}

async function createDrama(name: string, primaryLanguage?: DramaPrimaryLanguage, medium?: DramaMedium): Promise<string> {
  const created = await apiFetch('/api/dramas', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, primaryLanguage, medium }),
  })
  expect(created.status).toBe(201)
  const body = (await created.json()) as { id: string }
  return body.id
}

async function translator(language: 'zh-CN' | 'en' | 'ja' | 'ru'): Promise<TFunction> {
  const i18n = i18next.createInstance()
  await i18n.init({
    resources: {
      'zh-CN': { translation: zhCN },
      en: { translation: en },
      ja: { translation: ja },
      ru: { translation: ru },
    },
    lng: language,
    fallbackLng: 'zh-CN',
    interpolation: { escapeValue: false },
  })
  return i18n.getFixedT(language)
}

beforeAll(async () => {
  dramaId = await createDrama('Boot 测试剧本')
})

test('新建工作区启动后为空白剧本，不播种默认示例内容', async () => {
  const boot = await bootApp(dramaId, entityKillingFetch, await translator('zh-CN'))
  expect(boot.dramaId).toBe(dramaId)
  expect(boot.session.getEpisodeIds()).toHaveLength(1)
  expect(boot.entityStore.getCharacters()).toHaveLength(0)
  expect(boot.entityStore.getSets()).toHaveLength(0)
  expect((await serverCharacters()).characters).toHaveLength(0)

  const restored = await bootApp(dramaId, apiFetch)
  expect(restored.dramaId).toBe(dramaId)
  expect(restored.entityStore.getCharacters()).toHaveLength(0)
  boot.dispose()
  restored.dispose()
})

test.each([
  ['zh-CN', '第 1 集'],
  ['en', 'Episode 1'],
  ['ja', '第 1 話'],
  ['ru', 'Эпизод 1'],
] as const)('首次进入剧目时按界面语言命名第一集: %s', async (language, expectedTitle) => {
  const firstEpisodeDramaId = await createDrama(`Boot 测试剧本 ${language}`)

  const boot = await bootApp(firstEpisodeDramaId, apiFetch, await translator(language))
  const [firstEpisodeId] = boot.session.getEpisodeIds()

  expect(boot.session.getEpisodeTitle(firstEpisodeId!)).toBe(expectedTitle)
  boot.dispose()
})

test('boots a new drama and its first episode in the saved primary language', async () => {
  const id = await createDrama('Boot 日本語', 'ja')
  const boot = await bootApp(id, apiFetch, await translator('en'))
  try {
    const [episodeId] = boot.session.getEpisodeIds()
    expect(boot.session.getEpisodeTitle(episodeId!)).toBe('第 1 話')
    expect(boot.session.getContentLanguage()).toBe('ja')
  } finally {
    boot.dispose()
  }
})

test('interactive project reopens with its saved graph and scene content', async () => {
  const id = await createDrama('Last Ferry', undefined, 'interactive')
  const boot = await bootApp(id, apiFetch)
  try {
    const flow = boot.session.getInteractiveProject()?.flows[0]
    expect(flow).toMatchObject({ name: 'Last Ferry', nodes: [], edges: [] })
    const node = boot.session.addInteractiveNode(flow!.id, { name: 'Warehouse', x: 120, y: 55 })
    const ending = boot.session.addInteractiveNode(flow!.id, { name: 'Deck', x: 480, y: 55 })
    const entry = { flowId: flow!.id, nodeId: node.id }
    boot.session.setInteractiveEntry(entry)
    boot.session.upsertInteractiveVariable(flow!.id, { id: 'replays', name: 'Replays', type: 'integer', initial: 0 })
    boot.session.upsertInteractiveEdge({
      id: 'board', from: entry, to: { flowId: flow!.id, nodeId: ending.id },
      kind: 'choice', label: 'Board', order: 3,
    })
    const action = boot.session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID).find(({ type }) => type === 'action')!
    updateBlockText(boot.session, { blockId: action.blockId, text: 'The lights flicker.' })
    await boot.persistence.flush()

    const reopened = await bootApp(id, apiFetch)
    try {
      expect(reopened.session.getInteractiveProject()).toEqual(boot.session.getInteractiveProject())
      expect(reopened.session.getScene(node.sceneId)?.episodeId).toBe(INTERACTIVE_SCRIPT_ID)
      expect(reopened.session.getBlockText(action.blockId)).toBe('The lights flicker.')
    } finally {
      reopened.dispose()
    }
  } finally {
    boot.dispose()
  }
})

test('Agent scene edits merge with graph edits without splitting the node screenplay', async () => {
  const id = await createDrama('Agent interactive edit', undefined, 'interactive')
  const boot = await bootApp(id, apiFetch)
  try {
    const flowId = boot.session.getInteractiveProject()!.flows[0]!.id
    const first = boot.session.addInteractiveNode(flowId, { name: 'Warehouse', x: 0, y: 0 })
    const second = boot.session.addInteractiveNode(flowId, { name: 'Deck', x: 50, y: 0 })
    const [firstHeading, firstAction, , secondAction] = boot.session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)
    updateBlockText(boot.session, { blockId: firstAction!.blockId, text: 'The lights flicker.' })
    updateBlockText(boot.session, { blockId: secondAction!.blockId, text: 'The ferry leaves.' })
    await boot.persistence.flush()

    const execute = createScriptRunner()({
      dramaId: id,
      agentApi: createInjectAgentApi(app, id),
      locale: 'en',
      agentMessageId: 'agent_interactive_edit',
      onHistoryError: (error) => { throw error },
    })
    boot.session.updateInteractiveNode({ flowId, nodeId: first.id }, { x: 12, name: 'Old warehouse' })
    await execute('update_block', { blockId: firstAction!.blockId, text: 'The lights go out.' })
    await execute('append_blocks', {
      sceneId: first.sceneId,
      blocks: [{ type: 'action', text: 'A door opens.' }],
    })
    await expect(execute('delete_block', { blockId: firstHeading!.blockId })).rejects.toThrow('INVALID_INPUT')
    await expect(execute('create_scene', {
      episodeId: INTERACTIVE_SCRIPT_ID,
      afterSceneId: first.sceneId,
      intExt: 'EXT',
      timeOfDay: 'NIGHT',
      set: 'Stray set',
    })).rejects.toThrow('create_scene failed: INVALID_INPUT')
    await boot.persistence.flush()
    await boot.syncScript()

    expect(boot.session.getInteractiveProject()?.flows[0]?.nodes).toEqual([
      { ...first, x: 12, name: 'Old warehouse' },
      second,
    ])
    expect(boot.session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)).toMatchObject([
      { type: 'sceneHeading', sceneId: first.sceneId },
      { type: 'action', text: 'The lights go out.' },
      { type: 'action', text: 'A door opens.' },
      { type: 'sceneHeading', sceneId: second.sceneId },
      { type: 'action', text: 'The ferry leaves.' },
    ])
  } finally {
    boot.dispose()
  }
})

test('interactive Agent tools save graph, outline, and scene changes through the shared document', async () => {
  const id = await createDrama('Agent Last Ferry', undefined, 'interactive')
  const boot = await bootApp(id, apiFetch)
  try {
    const agent = createAgentRuntime({ providers: () => ({ providers: new Map(), defaultProvider: null }) })
    const binding = {
      scope: { dramaId: id, userId: LOCAL_USER_ID, sessionId: 'ferry-agent' },
      agentApi: createInjectAgentApi(app, id),
      listAssets: createAssetCatalog(app.db, id, LOCAL_USER_ID),
      locale: 'en' as const,
    }
    const tools = await agent.createTools(binding, 'ferry-message')
    const regularTools = await agent.createTools({
      ...binding, scope: { ...binding.scope, dramaId }, agentApi: createInjectAgentApi(app, dramaId),
    }, 'series-message')
    expect(regularTools).not.toHaveProperty('read_interactive_flow')
    expect(regularTools).not.toHaveProperty('update_interactive_outline')
    expect(regularTools).not.toHaveProperty('delete_interactive_flow')
    expect(tools['read_interactive_flow']?.metadata).toMatchObject({ impact: 'read', resource: 'interactive-flow' })
    expect(tools['delete_interactive_flow']?.metadata).toMatchObject({ impact: 'write', resource: 'interactive-flow' })

    async function call<Result = unknown>(name: string, input: object): Promise<Result> {
      const tool = tools[name]
      expect(tool?.execute, name).toBeTypeOf('function')
      const validation = await asSchema(tool!.inputSchema).validate!(input)
      if (!validation.success) throw validation.error
      return await tool!.execute!(validation.value, { toolCallId: name, messages: [], context: undefined }) as Result
    }

    const flowId = boot.session.getInteractiveProject()!.flows[0]!.id
    const { flowId: dockFlowId } = await call<{ flowId: string }>('create_interactive_flow', { name: 'Dock' })
    const { nodeId, sceneId } = await call<{ nodeId: string; sceneId: string }>('create_interactive_node', {
      flowId, name: 'Warehouse',
    })
    const { nodeId: dockNodeId, sceneId: dockSceneId } = await call<{ nodeId: string; sceneId: string }>('create_interactive_node', {
      flowId: dockFlowId, name: 'Warehouse',
    })
    const entry = { flowId, nodeId }
    const destination = { flowId: dockFlowId, nodeId: dockNodeId }
    const outline = 'Find the key in the warehouse and board the last ferry.'
    await call('update_interactive_outline', { outline })
    await call('update_interactive_flow', { flowId, name: 'Old warehouse' })
    await expect(call('update_interactive_flow', { flowId, outline: 'Old canvas outline' })).rejects.toThrow()
    await call('set_interactive_entry', { ref: entry })
    const { id: keyId } = await call<{ id: string }>('upsert_interactive_variable', {
      flowId: null, name: 'Has key', type: 'boolean', initial: false,
    })
    const { id: visitsId } = await call<{ id: string }>('upsert_interactive_variable', {
      flowId, name: 'Visits', type: 'integer', initial: 0,
    })
    const { assetId } = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: id, type: 'production_video', mimeType: 'video/mp4', buffer: Buffer.from('node video'),
    })
    const { assetId: otherAssetId } = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId, type: 'production_video', mimeType: 'video/mp4', buffer: Buffer.from('other project video'),
    })
    await expect(call('update_interactive_node', {
      ref: entry, patch: { media: { kind: 'video', assetId: otherAssetId } },
    })).rejects.toThrow('video asset')
    await call('update_interactive_node', {
      ref: entry,
      patch: {
        x: 240,
        borderColor: '#62bc6b',
        media: { kind: 'video', assetId },
        choiceWindow: { openAtMs: 2000, closeAtMs: 5000 },
        effects: [{ variableId: visitsId, operation: 'add', value: 1 }],
      },
      heading: { intExt: 'EXT', timeOfDay: 'NIGHT', location: 'Warehouse' },
    })
    await call('update_interactive_node', { ref: destination, patch: { ending: 'Safe on board' } })
    const checks = [
      { variableId: keyId, operator: 'eq', value: true },
      { variableId: visitsId, operator: 'gt', value: 1 },
    ]
    const { id: optionId } = await call<{ id: string }>('upsert_interactive_edge', {
      from: entry, to: destination, kind: 'choice', label: 'Open the side door', rule: { mode: 'any', checks },
      effects: [{ variableId: keyId, operation: 'set', value: true }],
    })
    const { id: fallbackId } = await call<{ id: string }>('upsert_interactive_edge', {
      from: entry, to: destination, kind: 'continue',
    })
    await call('upsert_interactive_edge', { from: entry, edgeId: optionId, label: 'Use the side door' })
    await call('reorder_interactive_edges', { from: entry, edgeIds: [fallbackId, optionId] })
    await expect(call('upsert_interactive_edge', {
      from: destination, to: entry, kind: 'continue', rule: { mode: 'all', checks: [checks[1]] },
    })).rejects.toThrow(/variable/i)
    await expect(call('delete_interactive_variable', { flowId: null, variableId: keyId })).rejects.toThrow('referenced')
    await expect(call('upsert_interactive_variable', {
      flowId, variableId: visitsId, name: 'Visits', type: 'boolean', initial: false,
    })).rejects.toThrow('referenced')

    await call('append_blocks', { sceneId, blocks: [{ type: 'action', text: 'The lights flicker.' }] })
    await call('create_storyboard_shots', {
      episodeId: INTERACTIVE_SCRIPT_ID, sceneId, shots: [{ description: 'A light flickers over the door.' }],
    })
    expect(await call('read_script', { sceneId })).toMatchObject({
      episodes: [{ scenes: [{ sceneId, blocks: [{ text: 'The lights flicker.' }] }] }],
    })
    await boot.syncScript()
    expect(await call('read_interactive_flow', { flowId })).toMatchObject({
      entry, outline, variables: [{ id: keyId }],
      flows: [{
        id: flowId,
        edges: [
          { id: fallbackId, to: destination },
          { id: optionId, label: 'Use the side door', rule: { mode: 'any', checks } },
        ],
      }],
    })
    expect(boot.session.getInteractiveProject()).toMatchObject({
      entry, outline,
      flows: [
        { id: flowId, name: 'Old warehouse', nodes: [{ id: nodeId, sceneId, x: 240, media: { kind: 'video', assetId } }] },
        { id: dockFlowId, nodes: [{ id: dockNodeId, name: 'Warehouse', ending: 'Safe on board', media: { kind: 'video' } }] },
      ],
    })
    expect(boot.session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID)).toContainEqual(expect.objectContaining({
      type: 'sceneHeading', sceneId, intExt: 'EXT', timeOfDay: 'NIGHT',
    }))
    expect(boot.session.getShotsByScene(sceneId)).toHaveLength(1)

    await call('update_interactive_node', { ref: entry, patch: { media: null, borderColor: null } })
    await call('delete_interactive_edge', { flowId, edgeId: optionId })
    await call('delete_interactive_variable', { flowId: null, variableId: keyId })
    await expect(call('delete_interactive_node', { ref: entry })).rejects.toThrow()
    await boot.syncScript()
    const editedNode = boot.session.getInteractiveProject()!.flows[0]!.nodes[0]!
    expect(editedNode.media).toBeUndefined()
    expect(editedNode.choiceWindow).toBeUndefined()
    expect(editedNode.borderColor).toBeUndefined()
    expect(boot.session.getScene(sceneId)).toBeDefined()

    await call('delete_interactive_node', { ref: entry, confirm: true })
    await boot.syncScript()
    expect(boot.session.getInteractiveProject()?.entry).toBeUndefined()
    expect(boot.session.getInteractiveProject()?.flows[0]).toMatchObject({ nodes: [], edges: [] })
    expect(boot.session.getScene(sceneId)).toBeUndefined()
    expect(boot.session.getShotsByScene(sceneId)).toEqual([])

    await expect(call('delete_interactive_flow', { flowId: dockFlowId, confirm: false })).rejects.toThrow()
    expect(await call('read_interactive_flow', { flowId: dockFlowId })).toMatchObject({ flows: [{ id: dockFlowId }] })
    await expect(call('delete_interactive_flow', { flowId: dockFlowId, confirm: true })).resolves.toMatchObject({
      flowId: dockFlowId, deleted: true,
    })
    await boot.syncScript()
    expect(boot.session.getInteractiveProject()).toMatchObject({ outline, flows: [{ id: flowId }] })
    expect(boot.session.getScene(dockSceneId)).toBeUndefined()
  } finally {
    boot.dispose()
  }
})

test('snapshotless legacy interactive dramas boot and reopen as continuous text', async () => {
  const id = 'legacy-interactive-boot'
  await registerDrama(app.db, id, 'Legacy interactive', undefined, 'interactive')
  const boot = await bootApp(id, apiFetch)
  try {
    expect(boot.medium).toBe('interactive')
    expect(boot.session.getInteractiveProject()).toBeUndefined()
    expect(boot.session.getEpisodeIds()).toEqual([INTERACTIVE_SCRIPT_ID])
    expect(boot.session.getEpisodeTitle(INTERACTIVE_SCRIPT_ID)).toBe('Legacy interactive')
    const action = boot.session.getEpisodeBlocks(INTERACTIVE_SCRIPT_ID).find(({ type }) => type === 'action')!
    updateBlockText(boot.session, { blockId: action.blockId, text: 'An older draft.' })
    await boot.persistence.flush()

    const reopened = await bootApp(id, apiFetch)
    try {
      expect(reopened.session.getInteractiveProject()).toBeUndefined()
      expect(reopened.session.getBlockText(action.blockId)).toBe('An older draft.')
    } finally {
      reopened.dispose()
    }
  } finally {
    boot.dispose()
  }
})

test('first browser boot opens an episode created by the Agent before a snapshot exists', async () => {
  const id = await createDrama('Agent-created first episode')
  const execute = createScriptRunner()({
    dramaId: id,
    agentApi: createInjectAgentApi(app, id),
    locale: 'en',
    agentMessageId: 'agent_first_episode',
    onHistoryError: (error) => { throw error },
  })
  const { episodeId } = await execute('create_episode', { title: 'The Arrival' }) as { episodeId: EpisodeId }
  const boot = await bootApp(id, apiFetch, await translator('en'))
  try {
    expect(boot.session.getEpisodeIds()).toEqual([episodeId])
    expect(boot.session.getEpisodeTitle(episodeId)).toBe('The Arrival')
    expect(boot.session.exportSnapshot().dramaId).toBe(id)
  } finally {
    boot.dispose()
  }
})

test('concurrent boots use one baseline and merge edits from both open documents', async () => {
  const id = await createDrama('Concurrent script sync')
  const translate = await translator('en')
  const [first, second] = await Promise.all([bootApp(id, apiFetch, translate), bootApp(id, apiFetch, translate)])
  try {
    const baselineIds = first.session.getEpisodeIds()
    expect(second.session.getEpisodeIds()).toEqual(baselineIds)
    const firstEdit = createEpisode(first.session, { title: 'First edit' })
    const secondEdit = createEpisode(second.session, { title: 'Second edit' })
    await Promise.all([first.persistence.flush(), second.persistence.flush()])
    await Promise.all([first.syncScript(), second.syncScript()])
    expect(first.session.getEpisodeIds()).toEqual(second.session.getEpisodeIds())
    expect(first.session.getEpisodeIds()).toEqual(expect.arrayContaining([...baselineIds, firstEdit, secondEdit]))
    await Promise.all([first.persistence.flush(), second.persistence.flush()])
    const { count } = await (await apiFetch(`/api/dramas/${id}/updates/meta`)).json()
    expect(count).toBe(2)
  } finally {
    first.dispose()
    second.dispose()
  }
})

test('merges Agent updates without discarding or reattributing browser edits', async () => {
  const id = await createDrama('Agent script sync')
  const boot = await bootApp(id, apiFetch, await translator('en'))
  try {
    const [episodeId] = boot.session.getEpisodeIds()
    const block = boot.session.getEpisodeBlocks(episodeId!).find(({ type }) => type === 'action')!
    const execute = createScriptRunner()({
      dramaId: id,
      agentApi: createInjectAgentApi(app, id),
      locale: 'en',
      agentMessageId: 'agent_update',
      onHistoryError: (error) => { throw error },
    })
    const browserEdit = createEpisode(boot.session, { title: 'Unsaved browser edit' })
    await execute('update_block', { blockId: block.blockId, text: 'Agent edit' })
    expect(boot.session.getBlockText(block.blockId)).toBe('')
    await boot.syncScript()
    expect(boot.session.getBlockText(block.blockId)).toBe('Agent edit')
    expect(boot.session.getEpisodeTitle(browserEdit)).toBe('Unsaved browser edit')
    const manualBlock = boot.session.getEpisodeBlocks(browserEdit).find(({ type }) => type === 'action')!
    updateBlockText(boot.session, { blockId: manualBlock.blockId, text: 'Browser edit' })
    await Promise.all([boot.persistence.flush(), boot.history.flush()])
    const { batches } = await (await apiFetch(`/api/dramas/${id}/history/batches?episodeId=${episodeId}`)).json()
    expect(batches).toEqual([expect.objectContaining({ source: 'agent', agentMessageId: 'agent_update' })])
    const restored = await bootApp(id, apiFetch)
    try {
      expect(restored.session.getBlockText(block.blockId)).toBe('Agent edit')
      expect(restored.session.getBlockText(manualBlock.blockId)).toBe('Browser edit')
    } finally {
      restored.dispose()
    }
  } finally {
    boot.dispose()
  }
})
