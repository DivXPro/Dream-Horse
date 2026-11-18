// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import i18next from 'i18next'
import type { TFunction } from 'i18next'
import { buildServer } from '@dreamloom/server/src/server.js'
import { createLocalObjectStorage } from '@dreamloom/server/src/storage/local.js'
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
    method !== 'GET' && (url.includes('/characters') || url.includes('/locations'))
  if (isEntityWrite) return Promise.resolve(new Response('boom', { status: 500 }))
  return apiFetch(input, init)
}

async function serverCharacters(): Promise<{ characters: { name: string }[] }> {
  const res = await fetch(`${origin}/api/dramas/${dramaId}/characters`)
  return (await res.json()) as { characters: { name: string }[] }
}

async function createDrama(name: string): Promise<string> {
  const created = await apiFetch('/api/dramas', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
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
  expect(boot.entityStore.getLocations()).toHaveLength(0)
  expect((await serverCharacters()).characters).toHaveLength(0)

  const restored = await bootApp(dramaId, apiFetch)
  expect(restored.dramaId).toBe(dramaId)
  expect(restored.entityStore.getCharacters()).toHaveLength(0)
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
