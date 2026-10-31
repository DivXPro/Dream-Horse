import { mkdtempSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { storeAsset } from '../src/storage/assets.js'
import { storeStageBlob } from '../src/stage/blobs.js'
import { registerTestWorkspaces } from './fixtures/register-workspaces.js'

let app: FastifyInstance
let assetsDir: string
let storage: ReturnType<typeof createLocalObjectStorage>
beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-assets-'))
  storage = createLocalObjectStorage(assetsDir)
  app = await buildServer({ dbPath: ':memory:', assetStorage: storage })
  await registerTestWorkspaces(app, ['w1', 'empty', 'missing', 'other', 'w-del', 'w-like', 'w-pref', 'w-prefdel', 'w-seq', 'w-up'])
})
afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

test('GET /snapshot returns 404 when missing', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/missing/snapshot' })
  expect(res.statusCode).toBe(404)
  expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'snapshot not found' } })
})

test('snapshot round-trip via HTTP', async () => {
  const dto = {
    workspaceId: 'w1',
    snapshotBytes: Buffer.from([1, 2, 3]).toString('base64'),
    frontier: '[]',
    version: Buffer.from([4]).toString('base64'),
    createdAt: 1,
  }
  expect(
    (await app.inject({ method: 'PUT', url: '/api/workspaces/w1/snapshot', payload: dto }))
      .statusCode,
  ).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/snapshot' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual(dto)
})

test('PUT /snapshot upserts (overwrites existing row)', async () => {
  const first = {
    workspaceId: 'w-up',
    snapshotBytes: Buffer.from([1]).toString('base64'),
    frontier: '[]',
    version: Buffer.from([1]).toString('base64'),
    createdAt: 1,
  }
  const second = { ...first, snapshotBytes: Buffer.from([9, 9]).toString('base64'), createdAt: 2 }
  await app.inject({ method: 'PUT', url: '/api/workspaces/w-up/snapshot', payload: first })
  await app.inject({ method: 'PUT', url: '/api/workspaces/w-up/snapshot', payload: second })
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w-up/snapshot' })
  expect(res.json()).toEqual(second)
})

test('PUT /snapshot with invalid body returns 400', async () => {
  const res = await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w1/snapshot',
    payload: { workspaceId: 'w1' },
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('BAD_REQUEST')
})

test('updates sequence assignment and meta', async () => {
  await app.inject({
    method: 'POST',
    url: '/api/workspaces/w1/updates',
    payload: {
      updates: [
        { bytes: 'AAE=', createdAt: 1 },
        { bytes: 'AAI=', createdAt: 2 },
      ],
    },
  })
  const meta = await app.inject({ method: 'GET', url: '/api/workspaces/w1/updates/meta' })
  expect(meta.json()).toEqual({ count: 2, bytes: 4, maxSequence: 2 })
  const list = await app.inject({ method: 'GET', url: '/api/workspaces/w1/updates?since=1' })
  expect(list.json().updates).toHaveLength(1) // sequence=2
})

test('POST /updates assigns contiguous sequences starting at maxSequence+1', async () => {
  const first = await app.inject({
    method: 'POST',
    url: '/api/workspaces/w-seq/updates',
    payload: { updates: [{ bytes: 'AAE=', createdAt: 1 }] },
  })
  expect(first.json()).toEqual({ sequences: [1] })
  const second = await app.inject({
    method: 'POST',
    url: '/api/workspaces/w-seq/updates',
    payload: {
      updates: [
        { bytes: 'AAI=', createdAt: 2 },
        { bytes: 'AAM=', createdAt: 3 },
      ],
    },
  })
  expect(second.json()).toEqual({ sequences: [2, 3] })
  const list = await app.inject({ method: 'GET', url: '/api/workspaces/w-seq/updates' })
  expect(list.json().updates.map((u: { sequence: number }) => u.sequence)).toEqual([1, 2, 3])
})

test('GET /updates returns full row shape ordered by sequence', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/updates' })
  expect(res.statusCode).toBe(200)
  expect(res.json().updates[0]).toEqual({
    workspaceId: 'w1',
    sequence: 1,
    bytes: 'AAE=',
    createdAt: 1,
  })
})

test('GET /updates/meta on empty workspace returns zeros', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/empty/updates/meta' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ count: 0, bytes: 0, maxSequence: 0 })
})

test('DELETE /updates clears all updates for the workspace', async () => {
  await app.inject({
    method: 'POST',
    url: '/api/workspaces/w-del/updates',
    payload: { updates: [{ bytes: 'AAE=', createdAt: 1 }] },
  })
  const del = await app.inject({ method: 'DELETE', url: '/api/workspaces/w-del/updates' })
  expect(del.statusCode).toBe(204)
  const meta = await app.inject({ method: 'GET', url: '/api/workspaces/w-del/updates/meta' })
  expect(meta.json()).toEqual({ count: 0, bytes: 0, maxSequence: 0 })
})

test('POST /updates with invalid body returns 400', async () => {
  const res = await app.inject({
    method: 'POST',
    url: '/api/workspaces/w1/updates',
    payload: { updates: [{ bytes: 'AAE=' }] },
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('BAD_REQUEST')
})

test('GET /preferences/:key returns 404 when missing', async () => {
  const res = await app.inject({
    method: 'GET',
    url: '/api/workspaces/w1/preferences/missing-key',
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
        url: '/api/workspaces/w1/preferences/editor',
        payload: { value },
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/preferences/editor' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ value })
})

test('PUT /preferences/:key upserts existing key', async () => {
  await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w1/preferences/editor',
    payload: { value: 'plain-string' },
  })
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/preferences/editor' })
  expect(res.json()).toEqual({ value: 'plain-string' })
})

test('preferences are scoped per workspace', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/other/preferences/editor' })
  expect(res.statusCode).toBe(404)
})

test('GET /preferences?prefix= returns only keys starting with the prefix', async () => {
  const put = (key: string, value: unknown) =>
    app.inject({
      method: 'PUT',
      url: `/api/workspaces/w-pref/preferences/${encodeURIComponent(key)}`,
      payload: { value },
    })
  await put('suggestion:block_1', { payload: { name: '陈默' }, sourceVersion: 1 })
  await put('suggestion:block_2', { payload: { name: '怀表' }, sourceVersion: 2 })
  await put('theme', 'dark')

  const res = await app.inject({
    method: 'GET',
    url: '/api/workspaces/w-pref/preferences?prefix=suggestion:',
  })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({
    preferences: [
      { key: 'suggestion:block_1', value: { payload: { name: '陈默' }, sourceVersion: 1 } },
      { key: 'suggestion:block_2', value: { payload: { name: '怀表' }, sourceVersion: 2 } },
    ],
  })

  const all = await app.inject({ method: 'GET', url: '/api/workspaces/w-pref/preferences' })
  expect(all.json().preferences).toHaveLength(3)
})

test('GET /preferences?prefix= treats % and _ in the prefix literally', async () => {
  await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w-like/preferences/s1%25x',
    payload: { value: 1 },
  })
  await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w-like/preferences/s100',
    payload: { value: 2 },
  })
  const res = await app.inject({
    method: 'GET',
    url: `/api/workspaces/w-like/preferences?prefix=${encodeURIComponent('s1%')}`,
  })
  expect(res.json()).toEqual({ preferences: [{ key: 's1%x', value: 1 }] })
})

test('DELETE /preferences/:key removes the key', async () => {
  await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w-prefdel/preferences/doomed',
    payload: { value: 'x' },
  })
  const del = await app.inject({
    method: 'DELETE',
    url: '/api/workspaces/w-prefdel/preferences/doomed',
  })
  expect(del.statusCode).toBe(204)
  const res = await app.inject({
    method: 'GET',
    url: '/api/workspaces/w-prefdel/preferences/doomed',
  })
  expect(res.statusCode).toBe(404)
})

test('PATCH /api/workspaces/:workspaceId renames and persists the workspace', async () => {
  const before = await app.inject({ method: 'GET', url: '/api/workspaces' })
  const createdAt = before.json().workspaces.find((item: { id: string }) => item.id === 'w1').createdAt
  const res = await app.inject({
    method: 'PATCH',
    url: '/api/workspaces/w1',
    payload: { name: '  雨夜便利店  ' },
  })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ id: 'w1', name: '雨夜便利店', createdAt })
  const after = await app.inject({ method: 'GET', url: '/api/workspaces' })
  expect(after.json().workspaces.find((item: { id: string }) => item.id === 'w1').name).toBe('雨夜便利店')
})

test('PATCH /api/workspaces/:workspaceId rejects invalid names', async () => {
  for (const name of ['', '   ', 'x'.repeat(121)]) {
    const res = await app.inject({ method: 'PATCH', url: '/api/workspaces/w1', payload: { name } })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('BAD_REQUEST')
  }
})

test('PATCH /api/workspaces/:workspaceId returns 404 for an unknown workspace', async () => {
  const res = await app.inject({ method: 'PATCH', url: '/api/workspaces/unknown', payload: { name: '新名称' } })
  expect(res.statusCode).toBe(404)
})

test('DELETE /api/workspaces/:workspaceId removes the script and its data', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/workspaces',
    payload: { name: '待删除剧本' },
  })
  expect(created.statusCode).toBe(201)
  const workspaceId = created.json().id as string

  // 各表都种一条,验证删除不是只摘掉目录项。
  await app.inject({
    method: 'PUT',
    url: `/api/workspaces/${workspaceId}/snapshot`,
    payload: {
      workspaceId,
      snapshotBytes: Buffer.from([1]).toString('base64'),
      frontier: '[]',
      version: Buffer.from([1]).toString('base64'),
      createdAt: 1,
    },
  })
  await app.inject({
    method: 'POST',
    url: `/api/workspaces/${workspaceId}/updates`,
    payload: { updates: [{ bytes: 'AAE=', createdAt: 1 }] },
  })
  await app.inject({
    method: 'PUT',
    url: `/api/workspaces/${workspaceId}/preferences/editor`,
    payload: { value: { fontSize: 14 } },
  })
  await app.inject({
    method: 'PUT',
    url: `/api/workspaces/${workspaceId}/characters/char_delete`,
    payload: { id: 'char_delete', name: '待删角色', color: 'slate', createdAt: 1 },
  })
  const { assetId } = await storeAsset(
    { db: app.db, storage },
    { workspaceId, type: 'character_avatar', buffer: Buffer.from([1, 2, 3]), mimeType: 'image/png' },
  )
  const stageBytes = Buffer.from('stage-blob')
  await storeStageBlob(
    { db: app.db, storage },
    { workspaceId, buffer: stageBytes, mimeType: 'application/octet-stream' },
  )
  const stageStorageKey = `stage/${createHash('sha256').update(stageBytes).digest('hex')}`

  const del = await app.inject({ method: 'DELETE', url: `/api/workspaces/${workspaceId}` })
  expect(del.statusCode).toBe(204)

  const list = await app.inject({ method: 'GET', url: '/api/workspaces' })
  expect(list.json().workspaces.some((item: { id: string }) => item.id === workspaceId)).toBe(false)
  // 工作区注册已删除:租户钩子对子路由统一 404。
  for (const url of [
    `/api/workspaces/${workspaceId}/snapshot`,
    `/api/workspaces/${workspaceId}/updates/meta`,
    `/api/workspaces/${workspaceId}/characters`,
    `/api/workspaces/${workspaceId}/assets/${assetId}`,
  ]) {
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404)
  }
  // 对象存储中的资产/3D 素材文件同步清理。
  expect(await storage.get(assetId)).toBeNull()
  expect(await storage.get(stageStorageKey)).toBeNull()
})

test('DELETE /api/workspaces/:workspaceId returns 404 for an unknown workspace', async () => {
  const res = await app.inject({ method: 'DELETE', url: '/api/workspaces/not-registered' })
  expect(res.statusCode).toBe(404)
  expect(res.json().error.code).toBe('WORKSPACE_NOT_FOUND')
})
