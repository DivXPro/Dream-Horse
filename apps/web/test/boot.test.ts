// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { createEpisode, updateBlockText } from '@dreamloom/script-core'
import type { DramaPrimaryLanguage, EpisodeId } from '@dreamloom/script-core'
import i18next from 'i18next'
import type { TFunction } from 'i18next'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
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

async function createDrama(name: string, primaryLanguage?: DramaPrimaryLanguage): Promise<string> {
  const created = await apiFetch('/api/dramas', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, primaryLanguage }),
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
