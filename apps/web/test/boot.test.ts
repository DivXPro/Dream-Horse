// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { createEpisode, INTERACTIVE_SCRIPT_ID, updateBlockText } from '@dreamloom/script-core'
import type { DramaMedium, DramaPrimaryLanguage, EpisodeId } from '@dreamloom/script-core'
import i18next from 'i18next'
import type { TFunction } from 'i18next'
import { buildServer } from '@dreamloom/server/src/server.js'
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
