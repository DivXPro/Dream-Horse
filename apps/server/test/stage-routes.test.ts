import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { scene3dLibraryEntries, scene3dSceneLibraryEntries } from '../src/db/schema.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestWorkspaces } from './fixtures/register-workspaces.js'

let app: FastifyInstance
let assetsDir: string

beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-stage-'))
  app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(assetsDir),
  })
  await registerTestWorkspaces(app, ['w1', 'w2', 'w-crud', 'w-names'])
})

afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

async function createScene(workspaceId: string, name = '码头夜景') {
  const response = await app.inject({
    method: 'POST',
    url: `/api/workspaces/${workspaceId}/scenes3d`,
    payload: { name },
  })
  expect(response.statusCode).toBe(201)
  return response.json().scene
}

test('creates, resolves and revision-checks a scene', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/workspaces/w1/scenes3d',
    payload: { name: '码头夜景' },
  })
  expect(created.statusCode).toBe(201)
  const scene = created.json().scene
  expect(scene).toMatchObject({
    workspaceId: 'w1',
    name: '码头夜景',
    scope: 'workspace',
    revision: 1,
    state: null,
    stateVersion: 1,
    libraryEntryIds: [],
  })
  expect(scene.id).toEqual(expect.any(String))
  expect(scene.createdAt).toEqual(expect.any(Number))
  expect(scene.updatedAt).toBe(scene.createdAt)

  const metadata = await app.inject({ method: 'GET', url: `/api/scenes3d/${scene.id}` })
  expect(metadata.statusCode).toBe(200)
  expect(metadata.json().scene.workspaceId).toBe('w1')

  const updated = await app.inject({
    method: 'PUT',
    url: `/api/workspaces/w1/scenes3d/${scene.id}`,
    payload: { name: '码头夜景', state: { sheets: {} }, expectedRevision: 1 },
  })
  expect(updated.statusCode).toBe(200)
  expect(updated.json().scene).toMatchObject({
    id: scene.id,
    revision: 2,
    state: { sheets: {} },
    libraryEntryIds: [],
  })

  const stale = await app.inject({
    method: 'PUT',
    url: `/api/workspaces/w1/scenes3d/${scene.id}`,
    payload: { name: '错误覆盖', state: {}, expectedRevision: 1 },
  })
  expect(stale.statusCode).toBe(409)
  expect(stale.json().error.code).toBe('REVISION_CONFLICT')

  const current = await app.inject({ method: 'GET', url: `/api/scenes3d/${scene.id}` })
  expect(current.json().scene).toMatchObject({ name: '码头夜景', revision: 2 })
})

test('lists, reads and deletes a scene in its workspace', async () => {
  const scene = await createScene('w-crud')

  const list = await app.inject({ method: 'GET', url: '/api/workspaces/w-crud/scenes3d' })
  expect(list.statusCode).toBe(200)
  expect(list.json().scenes.map((item: { id: string }) => item.id)).toEqual([scene.id])

  const read = await app.inject({
    method: 'GET',
    url: `/api/workspaces/w-crud/scenes3d/${scene.id}`,
  })
  expect(read.statusCode).toBe(200)
  expect(read.json().scene).toMatchObject({ id: scene.id, state: null, revision: 1 })

  const removed = await app.inject({
    method: 'DELETE',
    url: `/api/workspaces/w-crud/scenes3d/${scene.id}`,
  })
  expect(removed.statusCode).toBe(204)
  expect((await app.inject({ method: 'GET', url: `/api/scenes3d/${scene.id}` })).statusCode).toBe(404)
})

test('accepts trimmed scene names at the 1 and 120 character boundaries', async () => {
  const one = await createScene('w-names', '  夜  ')
  expect(one.name).toBe('夜')
  const longest = await createScene('w-names', `  ${'长'.repeat(120)}  `)
  expect(longest.name).toBe('长'.repeat(120))

  const renamed = await app.inject({
    method: 'PUT',
    url: `/api/workspaces/w-names/scenes3d/${one.id}`,
    payload: { name: '  雨  ', state: null, expectedRevision: 1 },
  })
  expect(renamed.statusCode).toBe(200)
  expect(renamed.json().scene.name).toBe('雨')
})

test('rejects empty, non-string and overlong scene names', async () => {
  const scene = await createScene('w-names', '原名称')
  for (const name of ['', '   ', '长'.repeat(121), 42]) {
    const created = await app.inject({
      method: 'POST',
      url: '/api/workspaces/w-names/scenes3d',
      payload: { name },
    })
    expect(created.statusCode).toBe(400)
    expect(created.json().error.code).toBe('BAD_REQUEST')

    const updated = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/w-names/scenes3d/${scene.id}`,
      payload: { name, state: null, expectedRevision: 1 },
    })
    expect(updated.statusCode).toBe(400)
    expect(updated.json().error.code).toBe('BAD_REQUEST')
  }
})

test('returns 404 for unknown scenes', async () => {
  const read = await app.inject({ method: 'GET', url: '/api/workspaces/w1/scenes3d/stage_missing' })
  expect(read.statusCode).toBe(404)
  const metadata = await app.inject({ method: 'GET', url: '/api/scenes3d/stage_missing' })
  expect(metadata.statusCode).toBe(404)
  const updated = await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w1/scenes3d/stage_missing',
    payload: { name: '不存在', state: {}, expectedRevision: 1 },
  })
  expect(updated.statusCode).toBe(404)
  const removed = await app.inject({
    method: 'DELETE',
    url: '/api/workspaces/w1/scenes3d/stage_missing',
  })
  expect(removed.statusCode).toBe(404)
})

test('returns 404 for cross-workspace scene reads and writes', async () => {
  const scene = await createScene('w1', '不可越界')

  const read = await app.inject({
    method: 'GET',
    url: `/api/workspaces/w2/scenes3d/${scene.id}`,
  })
  expect(read.statusCode).toBe(404)
  const updated = await app.inject({
    method: 'PUT',
    url: `/api/workspaces/w2/scenes3d/${scene.id}`,
    payload: { name: '越界写入', state: {}, expectedRevision: 1 },
  })
  expect(updated.statusCode).toBe(404)
  const removed = await app.inject({
    method: 'DELETE',
    url: `/api/workspaces/w2/scenes3d/${scene.id}`,
  })
  expect(removed.statusCode).toBe(404)

  const current = await app.inject({ method: 'GET', url: `/api/scenes3d/${scene.id}` })
  expect(current.json().scene).toMatchObject({ name: '不可越界', revision: 1 })
})

test('rejects malformed update bodies', async () => {
  const scene = await createScene('w1', '校验更新')
  for (const payload of [
    { name: '缺少状态', expectedRevision: 1 },
    { name: '缺少版本', state: {} },
    { name: '错误版本', state: {}, expectedRevision: 1.5 },
    { name: '错误版本', state: {}, expectedRevision: '1' },
  ]) {
    const response = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/w1/scenes3d/${scene.id}`,
      payload,
    })
    expect(response.statusCode).toBe(400)
    expect(response.json().error.code).toBe('BAD_REQUEST')
  }
})

test('retains missing library dependencies until the state stops referencing them', async () => {
  const now = Date.now()
  await app.db.insert(scene3dLibraryEntries).values([
    {
      id: 'entry_model',
      workspaceId: 'w-crud',
      kind: 'model',
      name: '模型',
      scope: 'workspace',
      entryJson: { id: 'entry_model', kind: 'model', name: '模型' },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'entry_pose',
      workspaceId: 'w-crud',
      kind: 'pose',
      name: '姿势',
      scope: 'workspace',
      entryJson: { id: 'entry_pose', kind: 'pose', name: '姿势' },
      createdAt: now,
      updatedAt: now,
    },
  ])
  const scene = await createScene('w-crud', '依赖追踪')
  const state = {
    placements: JSON.stringify([{ libraryEntryId: 'entry_model' }, { libraryEntryId: 'entry_unknown' }]),
    pose: 'entry_pose',
  }
  const save = (expectedRevision: number, nextState: unknown) => app.inject({
    method: 'PUT',
    url: `/api/workspaces/w-crud/scenes3d/${scene.id}`,
    payload: { name: '依赖追踪', state: nextState, expectedRevision },
  })

  const first = await save(1, state)
  expect(first.statusCode).toBe(200)
  expect(first.json().scene.libraryEntryIds.sort()).toEqual(['entry_model', 'entry_pose'])

  await app.db.delete(scene3dSceneLibraryEntries).where(eq(scene3dSceneLibraryEntries.entryId, 'entry_model'))
  await app.db.delete(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.id, 'entry_model'))
  const second = await save(2, state)
  expect(second.statusCode).toBe(200)
  expect(second.json().scene.libraryEntryIds.sort()).toEqual(['entry_model', 'entry_pose'])

  const third = await save(3, { pose: 'entry_pose' })
  expect(third.statusCode).toBe(200)
  expect(third.json().scene.libraryEntryIds).toEqual(['entry_pose'])
})

test('lists published scenes through the global catalog without registering a global tenant', async () => {
  const scene = await createScene('w1', '公共场景')
  const published = await app.inject({
    method: 'POST',
    url: `/api/workspaces/w1/scenes3d/${scene.id}/publish`,
  })
  expect(published.statusCode).toBe(201)

  const list = await app.inject({ method: 'GET', url: '/api/workspaces/global/scenes3d' })
  expect(list.statusCode).toBe(200)
  expect(list.json().scenes).toEqual([
    expect.objectContaining({
      id: published.json().scene.id,
      name: '公共场景',
      scope: 'global',
      workspaceId: 'global',
    }),
  ])
})
