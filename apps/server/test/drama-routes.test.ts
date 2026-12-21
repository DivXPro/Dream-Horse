import { mkdtempSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { createDramaSession, createHttpDramaStore, snapshotRowFromSession } from '@dreamloom/script-core'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { storeAsset } from '../src/storage/assets.js'
import { readDramaSession } from '../src/storage/script.js'
import { storeStageBlob } from '../src/stage/blobs.js'
import { registerDrama } from '../src/tenancy.js'
import { registerTestDramas } from './fixtures/register-dramas.js'
import { dramaMembers } from '../src/db/schema.js'
import { eq } from 'drizzle-orm'

let app: FastifyInstance
let assetsDir: string
let storage: ReturnType<typeof createLocalObjectStorage>
beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-assets-'))
  storage = createLocalObjectStorage(assetsDir)
  app = await buildServer({ dbPath: ':memory:', assetStorage: storage })
  await registerTestDramas(app, ['w1', 'empty', 'missing', 'other', 'w-del', 'w-like', 'w-pref', 'w-prefdel', 'w-seq', 'w-up'])
})
afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

test('GET /snapshot returns 404 when missing', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/dramas/missing/snapshot' })
  expect(res.statusCode).toBe(404)
  expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'snapshot not found' } })
})

test.each([
  { artStyle: undefined, aspectRatio: undefined, expectedRatio: '16:9' },
  { artStyle: 'noir', aspectRatio: '9:16', expectedRatio: '9:16' },
])('creates an interactive project with $expectedRatio framing (style $artStyle)', async ({ artStyle, aspectRatio, expectedRatio }) => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/dramas',
    payload: { name: '末班渡轮', medium: 'interactive', primaryLanguage: 'zh-CN', artStyle, initialEpisodeTitle: '第 1 集', aspectRatio },
  })
  expect(response.statusCode).toBe(201)
  const { id, medium } = response.json()
  expect(medium).toBe('interactive')

  const stored = await app.inject({ method: 'GET', url: `/api/dramas/${id}` })
  expect(stored.json()).toMatchObject({ name: '末班渡轮', medium: 'interactive' })
  const session = await readDramaSession(app.db, id)
  expect(session.getEpisodeIds()).toEqual(['script'])
  expect(session.getEpisodeTitle('script')).toBe('末班渡轮')
  expect(session.getInteractiveProject()).toEqual({
    aspectRatio: expectedRatio,
    variables: [],
    flows: [{ id: expect.any(String), name: '末班渡轮', nodes: [], edges: [], variables: [] }],
  })
  expect(session.getEpisodeBlocks('script')).toEqual([])
  expect(session.getProductionSettings().artStyle).toBe(artStyle)
})

test('rejects an unsupported interactive film aspect ratio', async () => {
  const response = await app.inject({
    method: 'POST', url: '/api/dramas', payload: { name: 'Invalid ratio', medium: 'interactive', aspectRatio: '1:1' },
  })
  expect(response.statusCode).toBe(400)
})

test('setting a style on a snapshotless legacy interactive draft preserves the text entry point', async () => {
  const id = 'legacy-interactive-style'
  await registerDrama(app.db, id, 'Legacy screenplay', undefined, 'interactive')
  const response = await app.inject({
    method: 'PATCH',
    url: `/api/dramas/${id}`,
    payload: { artStyle: 'noir' },
  })
  expect(response.statusCode).toBe(200)
  const session = await readDramaSession(app.db, id)
  expect(session.getInteractiveProject()).toBeUndefined()
  expect(session.getEpisodeTitle('script')).toBe('Legacy screenplay')
  expect(session.getEpisodeBlocks('script').map(({ type }) => type)).toEqual(['sceneHeading', 'action'])
  expect(session.getProductionSettings().artStyle).toBe('noir')
})

test('snapshot round-trip via HTTP', async () => {
  const dto = {
    dramaId: 'w1',
    snapshotBytes: Buffer.from([1, 2, 3]).toString('base64'),
    frontier: '[]',
    version: Buffer.from([4]).toString('base64'),
    createdAt: 1,
  }
  expect(
    (await app.inject({ method: 'PUT', url: '/api/dramas/w1/snapshot', payload: dto }))
      .statusCode,
  ).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/snapshot' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual(dto)
})

test('PUT /snapshot upserts (overwrites existing row)', async () => {
  const first = {
    dramaId: 'w-up',
    snapshotBytes: Buffer.from([1]).toString('base64'),
    frontier: '[]',
    version: Buffer.from([1]).toString('base64'),
    createdAt: 1,
  }
  const second = { ...first, snapshotBytes: Buffer.from([9, 9]).toString('base64'), createdAt: 2 }
  await app.inject({ method: 'PUT', url: '/api/dramas/w-up/snapshot', payload: first })
  await app.inject({ method: 'PUT', url: '/api/dramas/w-up/snapshot', payload: second })
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w-up/snapshot' })
  expect(res.json()).toEqual(second)
})

test('PUT /snapshot with invalid body returns 400', async () => {
  const res = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w1/snapshot',
    payload: { dramaId: 'w1' },
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('BAD_REQUEST')
})

test('updates sequence assignment and meta', async () => {
  await app.inject({
    method: 'POST',
    url: '/api/dramas/w1/updates',
    payload: {
      updates: [
        { bytes: 'AAE=', createdAt: 1 },
        { bytes: 'AAI=', createdAt: 2 },
      ],
    },
  })
  const meta = await app.inject({ method: 'GET', url: '/api/dramas/w1/updates/meta' })
  expect(meta.json()).toEqual({ count: 2, bytes: 4, maxSequence: 2 })
  const list = await app.inject({ method: 'GET', url: '/api/dramas/w1/updates?since=1' })
  expect(list.json().updates).toHaveLength(1) // sequence=2
})

test('POST /updates assigns contiguous sequences starting at maxSequence+1', async () => {
  const first = await app.inject({
    method: 'POST',
    url: '/api/dramas/w-seq/updates',
    payload: { updates: [{ bytes: 'AAE=', createdAt: 1 }] },
  })
  expect(first.json()).toEqual({ sequences: [1] })
  const second = await app.inject({
    method: 'POST',
    url: '/api/dramas/w-seq/updates',
    payload: {
      updates: [
        { bytes: 'AAI=', createdAt: 2 },
        { bytes: 'AAM=', createdAt: 3 },
      ],
    },
  })
  expect(second.json()).toEqual({ sequences: [2, 3] })
  const list = await app.inject({ method: 'GET', url: '/api/dramas/w-seq/updates' })
  expect(list.json().updates.map((u: { sequence: number }) => u.sequence)).toEqual([1, 2, 3])
})

test('GET /updates returns full row shape ordered by sequence', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/updates' })
  expect(res.statusCode).toBe(200)
  expect(res.json().updates[0]).toEqual({
    dramaId: 'w1',
    sequence: 1,
    bytes: 'AAE=',
    createdAt: 1,
  })
})

test('GET /updates/meta on empty drama returns zeros', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/dramas/empty/updates/meta' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ count: 0, bytes: 0, maxSequence: 0 })
})

test('DELETE /updates clears all updates for the drama', async () => {
  await app.inject({
    method: 'POST',
    url: '/api/dramas/w-del/updates',
    payload: { updates: [{ bytes: 'AAE=', createdAt: 1 }] },
  })
  const del = await app.inject({ method: 'DELETE', url: '/api/dramas/w-del/updates' })
  expect(del.statusCode).toBe(204)
  const meta = await app.inject({ method: 'GET', url: '/api/dramas/w-del/updates/meta' })
  expect(meta.json()).toEqual({ count: 0, bytes: 0, maxSequence: 0 })
})

test('POST /updates with invalid body returns 400', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/dramas/w1/updates',
    payload: { updates: [{ bytes: 'AAE=' }] },
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('BAD_REQUEST')
})

test('GET /preferences/:key returns 404 when missing', async () => {
  const res = await app.inject({
    method: 'GET',
    url: '/api/dramas/w1/preferences/missing-key',
  })
  expect(res.statusCode).toBe(404)
  expect(res.json()).toEqual({
    error: { code: 'NOT_FOUND', message: 'preference not found' },
  })
})

test('preference round-trip via HTTP (arbitrary JSON value)', async () => {
  const value = { theme: 'dark', fontSize: 14, nested: { a: [1, 2] } }
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/dramas/w1/preferences/editor',
        payload: { value },
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/preferences/editor' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ value })
})

test('PUT /preferences/:key upserts existing key', async () => {
  await app.inject({
    method: 'PUT',
    url: '/api/dramas/w1/preferences/editor',
    payload: { value: 'plain-string' },
  })
  const res = await app.inject({ method: 'GET', url: '/api/dramas/w1/preferences/editor' })
  expect(res.json()).toEqual({ value: 'plain-string' })
})

test('preferences are scoped per drama', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/dramas/other/preferences/editor' })
  expect(res.statusCode).toBe(404)
})

test('GET /preferences?prefix= returns only keys starting with the prefix', async () => {
  const put = (key: string, value: unknown) =>
    app.inject({
      method: 'PUT',
      url: `/api/dramas/w-pref/preferences/${encodeURIComponent(key)}`,
      payload: { value },
    })
  await put('suggestion:block_1', { payload: { name: '陈默' }, sourceVersion: 1 })
  await put('suggestion:block_2', { payload: { name: '怀表' }, sourceVersion: 2 })
  await put('theme', 'dark')

  const res = await app.inject({
    method: 'GET',
    url: '/api/dramas/w-pref/preferences?prefix=suggestion:',
  })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({
    preferences: [
      { key: 'suggestion:block_1', value: { payload: { name: '陈默' }, sourceVersion: 1 } },
      { key: 'suggestion:block_2', value: { payload: { name: '怀表' }, sourceVersion: 2 } },
    ],
  })

  const all = await app.inject({ method: 'GET', url: '/api/dramas/w-pref/preferences' })
  expect(all.json().preferences).toHaveLength(3)
})

test('GET /preferences?prefix= treats % and _ in the prefix literally', async () => {
  await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-like/preferences/s1%25x',
    payload: { value: 1 },
  })
  await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-like/preferences/s100',
    payload: { value: 2 },
  })
  const res = await app.inject({
    method: 'GET',
    url: `/api/dramas/w-like/preferences?prefix=${encodeURIComponent('s1%')}`,
  })
  expect(res.json()).toEqual({ preferences: [{ key: 's1%x', value: 1 }] })
})

test('DELETE /preferences/:key removes the key', async () => {
  await app.inject({
    method: 'PUT',
    url: '/api/dramas/w-prefdel/preferences/doomed',
    payload: { value: 'x' },
  })
  const del = await app.inject({
    method: 'DELETE',
    url: '/api/dramas/w-prefdel/preferences/doomed',
  })
  expect(del.statusCode).toBe(204)
  const res = await app.inject({
    method: 'GET',
    url: '/api/dramas/w-prefdel/preferences/doomed',
  })
  expect(res.statusCode).toBe(404)
})

test('persists the chosen primary language in the drama catalog', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/dramas',
    headers: { 'accept-language': 'en' },
    payload: { name: 'Le train de nuit', medium: 'film', primaryLanguage: 'fr' },
  })
  expect(created.statusCode).toBe(201)
  const { id } = created.json()
  expect(created.json().primaryLanguage).toBe('fr')

  const detail = await app.inject({ url: `/api/dramas/${id}`, headers: { 'accept-language': 'ja' } })
  expect(detail.json().primaryLanguage).toBe('fr')
  const renamed = await app.inject({
    method: 'PATCH',
    url: `/api/dramas/${id}`,
    payload: { name: 'Le dernier train' },
  })
  expect(renamed.json().primaryLanguage).toBe('fr')
  const catalog = await app.inject({ url: '/api/dramas' })
  expect(catalog.json().dramas).toContainEqual(expect.objectContaining({ id, primaryLanguage: 'fr' }))
})

test('POST returns the createdAt persisted with the drama', async () => {
  let now = 1_700_000_000_000
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++now)
  const created = await app.inject({
    method: 'POST',
    url: '/api/dramas',
    payload: { name: '时间戳一致', medium: 'film' },
  })
  clock.mockRestore()
  expect(created.statusCode).toBe(201)
  const drama = created.json()
  const persisted = await app.inject({ url: `/api/dramas/${drama.id}` })
  expect(persisted.json().createdAt).toBe(drama.createdAt)
})

test('updates and clears a legacy drama style in the catalog and script', async () => {
  const created = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: '旧剧目风格' } })
  const { id } = created.json()
  const store = createHttpDramaStore('/api', id, async (input, init) => {
    const response = await app.inject({
      url: String(input), method: 'PUT', headers: init?.headers as Record<string, string>, payload: String(init?.body),
    })
    return new Response(null, { status: response.statusCode })
  })
  const session = createDramaSession({ dramaId: id, episodes: {}, productionSettings: { budgetSec: 20, artStyle: '赛璐珞动画' } })
  await store.initializeSnapshot(snapshotRowFromSession(session))

  expect((await app.inject(`/api/dramas/${id}`)).json().artStyle).toBe('赛璐珞动画')
  expect((await app.inject('/api/dramas')).json().dramas).toContainEqual(expect.objectContaining({ id, artStyle: '赛璐珞动画' }))

  const url = `/api/dramas/${id}`
  const changed = await app.inject({ method: 'PATCH', url, payload: { artStyle: 'realist' } })
  expect(changed.statusCode).toBe(200)
  expect(changed.json().artStyle).toBe('realist')
  expect((await app.inject(url)).json().artStyle).toBe('realist')
  expect((await app.inject('/api/dramas')).json().dramas).toContainEqual(expect.objectContaining({ id, artStyle: 'realist' }))

  const cleared = await app.inject({ method: 'PATCH', url, payload: { artStyle: '' } })
  expect(cleared.statusCode).toBe(200)
  expect(cleared.json()).not.toHaveProperty('artStyle')
  expect((await app.inject(url)).json()).not.toHaveProperty('artStyle')
  expect((await readDramaSession(app.db, id)).getProductionSettings()).toEqual({ budgetSec: 20 })
})

test('sets the style of an unopened drama with its first episode', async () => {
  const created = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: '新剧目', primaryLanguage: 'fr' } })
  const { id } = created.json()
  const updated = await app.inject({
    method: 'PATCH',
    url: `/api/dramas/${id}`,
    payload: { artStyle: 'realist', initialEpisodeTitle: 'Épisode 1' },
  })
  expect(updated.statusCode).toBe(200)
  expect(updated.json().artStyle).toBe('realist')
  const session = await readDramaSession(app.db, id)
  expect(session.getEpisodeIds()).toHaveLength(1)
  expect(Object.values(session.exportSnapshot().episodes)).toEqual([
    expect.objectContaining({ title: 'Épisode 1' }),
  ])
})

test('rejects the detection-only Latin bucket as a primary language', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/dramas',
    payload: { name: 'New drama', primaryLanguage: 'latin' },
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('BAD_REQUEST')
})

test('PATCH /api/dramas/:dramaId renames and persists the drama', async () => {
  const before = await app.inject({ method: 'GET', url: '/api/dramas' })
  const createdAt = before.json().dramas.find((item: { id: string }) => item.id === 'w1').createdAt
  const res = await app.inject({
    method: 'PATCH',
    url: '/api/dramas/w1',
    payload: { name: '  雨夜便利店  ' },
  })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ id: 'w1', name: '雨夜便利店', medium: 'series', primaryLanguage: null, createdAt })
  const after = await app.inject({ method: 'GET', url: '/api/dramas' })
  expect(after.json().dramas.find((item: { id: string }) => item.id === 'w1').name).toBe('雨夜便利店')
})

test('PATCH /api/dramas/:dramaId rejects invalid names', async () => {
  for (const name of ['', '   ', 'x'.repeat(121)]) {
    const res = await app.inject({ method: 'PATCH', url: '/api/dramas/w1', payload: { name } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('BAD_REQUEST')
  }
})

test('PATCH sets and then changes the primary language of an existing drama', async () => {
  const created = await app.inject({
    method: 'POST', url: '/api/dramas', payload: { name: '老剧目', medium: 'film' },
  })
  const drama = created.json()
  expect(drama.primaryLanguage).toBeNull()
  const url = `/api/dramas/${drama.id}`

  for (const primaryLanguage of ['en', 'ja']) {
    const updated = await app.inject({ method: 'PATCH', url, payload: { primaryLanguage } })
    expect(updated.statusCode).toBe(200)
    expect(updated.json()).toEqual({ ...drama, primaryLanguage })
    expect((await app.inject({ url })).json()).toEqual({ ...drama, primaryLanguage })
  }

  const catalog = await app.inject({ url: '/api/dramas' })
  expect(catalog.json().dramas).toContainEqual({ ...drama, primaryLanguage: 'ja' })
})

test('PATCH rejects invalid drama language updates without applying other changes', async () => {
  const url = '/api/dramas/empty'
  const before = (await app.inject({ url })).json()
  for (const payload of [{}, { primaryLanguage: null }, { name: '新名称', primaryLanguage: 'latin' }]) {
    const updated = await app.inject({ method: 'PATCH', url, payload })
    expect(updated.statusCode).toBe(400)
    expect(updated.json().error.code).toBe('BAD_REQUEST')
  }
  expect((await app.inject({ url })).json()).toEqual(before)
})

test('PATCH /api/dramas/:dramaId returns 404 for an unknown drama', async () => {
  const res = await app.inject({ method: 'PATCH', url: '/api/dramas/unknown', payload: { name: '新名称' } })
  expect(res.statusCode).toBe(404)
})

test('DELETE /api/dramas/:dramaId removes the script and its data', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/dramas',
    payload: { name: '待删除剧本' },
  })
  expect(created.statusCode).toBe(201)
  const dramaId = created.json().id as string

  // 各表都种一条,验证删除不是只摘掉目录项。
  await app.inject({
    method: 'PUT',
    url: `/api/dramas/${dramaId}/snapshot`,
    payload: {
      dramaId,
      snapshotBytes: Buffer.from([1]).toString('base64'),
      frontier: '[]',
      version: Buffer.from([1]).toString('base64'),
      createdAt: 1,
    },
  })
  await app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/updates`,
    payload: { updates: [{ bytes: 'AAE=', createdAt: 1 }] },
  })
  await app.inject({
    method: 'PUT',
    url: `/api/dramas/${dramaId}/preferences/editor`,
    payload: { value: { fontSize: 14 } },
  })
  await app.inject({
    method: 'PUT',
    url: `/api/dramas/${dramaId}/characters/char_delete`,
    payload: { id: 'char_delete', name: '待删角色', color: 'slate', createdAt: 1 },
  })
  const { assetId } = await storeAsset(
    { db: app.db, storage },
    { dramaId, type: 'character_avatar', buffer: Buffer.from([1, 2, 3]), mimeType: 'image/png' },
  )
  const stageBytes = Buffer.from('stage-blob')
  await storeStageBlob(
    { db: app.db, storage },
    { dramaId, buffer: stageBytes, mimeType: 'application/octet-stream' },
  )
  const stageStorageKey = `stage/${createHash('sha256').update(stageBytes).digest('hex')}`

  const del = await app.inject({ method: 'DELETE', url: `/api/dramas/${dramaId}` })
  expect(del.statusCode).toBe(204)
  expect(await app.db.select().from(dramaMembers).where(eq(dramaMembers.dramaId, dramaId))).toEqual([])

  const list = await app.inject({ method: 'GET', url: '/api/dramas' })
  expect(list.json().dramas.some((item: { id: string }) => item.id === dramaId)).toBe(false)
  // 工作区注册已删除:租户钩子对子路由统一 404。
  for (const url of [
    `/api/dramas/${dramaId}/snapshot`,
    `/api/dramas/${dramaId}/updates/meta`,
    `/api/dramas/${dramaId}/characters`,
    `/api/dramas/${dramaId}/assets/${assetId}`,
  ]) {
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404)
  }
  // 对象存储中的资产/3D 素材文件同步清理。
  expect(await storage.get(assetId)).toBeNull()
  expect(await storage.get(stageStorageKey)).toBeNull()
})

test('DELETE /api/dramas/:dramaId returns 404 for an unknown drama', async () => {
  const res = await app.inject({ method: 'DELETE', url: '/api/dramas/not-registered' })
  expect(res.statusCode).toBe(404)
  expect(res.json().error.code).toBe('DRAMA_NOT_FOUND')
})
