import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { eq } from 'drizzle-orm'
import { dramaMembers } from '../src/db/schema.js'
import type { PrincipalProvider } from '../src/identity.js'

let app: FastifyInstance
let tmp: string
let dramaId: string
beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'dreamloom-tenancy-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(join(tmp, 'assets')) })
  const created = await app.inject({ method: 'POST', url: '/api/dramas', payload: { name: '显式 ID 剧本' } })
  dramaId = created.json<{ id: string }>().id
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

test('未注册的工作区一律 404 DRAMA_NOT_FOUND(读/写路由同等)', async () => {
  const read = await app.inject({ method: 'GET', url: '/api/dramas/drama_nope/characters' })
  expect(read.statusCode).toBe(404)
  expect(read.json().error.code).toBe('DRAMA_NOT_FOUND')

  const write = await app.inject({ method: 'POST', url: '/api/dramas/drama_nope/agent/sessions' })
  expect(write.statusCode).toBe(404)
  expect(write.json().error.code).toBe('DRAMA_NOT_FOUND')
})

test('工作区必须显式创建;无 dramaId 的路由不受影响', async () => {
  const list = await app.inject({ method: 'GET', url: '/api/dramas' })
  expect(list.json<{ dramas: { id: string }[] }>().dramas).toHaveLength(1)
  const res = await app.inject({ method: 'GET', url: `/api/dramas/${dramaId}/characters` })
  expect(res.statusCode).toBe(200)

  const health = await app.inject({ method: 'GET', url: '/api/health' })
  expect(health.statusCode).toBe(200)
})

test('创建剧目时当前用户成为 owner，客户端身份头不能伪造身份', async () => {
  const created = await app.inject({
    method: 'POST',
    url: '/api/dramas',
    headers: { 'x-user-id': 'attacker' },
    payload: { name: '本地身份边界' },
  })
  expect(created.statusCode).toBe(201)
  const rows = await app.db.select().from(dramaMembers).where(eq(dramaMembers.dramaId, created.json().id))
  expect(rows).toEqual([expect.objectContaining({ userId: 'user_local', role: 'owner' })])
  const listed = await app.inject({ method: 'GET', url: '/api/dramas', headers: { 'x-user-id': 'attacker' } })
  expect(listed.json().dramas.map((drama: { id: string }) => drama.id)).toContain(created.json().id)
})

test('制片位置按剧目和用户独立保存，只读成员也能保存自己的位置', async () => {
  let currentUser = 'alice'
  const local = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(join(tmp, 'production-position')),
    principalProvider: {
      resolve: async () => ({ userId: currentUser, actorType: 'user', scopes: ['drama:read', 'drama:write'] }),
    },
  })
  try {
    const shared = await local.inject({ method: 'POST', url: '/api/dramas', payload: { name: '共享剧目' } })
    const other = await local.inject({ method: 'POST', url: '/api/dramas', payload: { name: '另一个剧目' } })
    const sharedId = shared.json<{ id: string }>().id
    const sharedUrl = `/api/dramas/${sharedId}/production-position`
    const otherUrl = `/api/dramas/${other.json<{ id: string }>().id}/production-position`
    const first = { episodeId: 'episode_1', sceneId: 'scene_1', rollId: 'roll_1' }
    const latest = { episodeId: 'episode_2', sceneId: 'scene_2', rollId: null }

    expect((await local.inject({ method: 'GET', url: sharedUrl })).json()).toEqual({ position: null })
    expect((await local.inject({ method: 'PUT', url: sharedUrl, payload: first })).statusCode).toBe(204)
    expect((await local.inject({ method: 'PUT', url: sharedUrl, payload: latest })).statusCode).toBe(204)
    expect((await local.inject({ method: 'GET', url: otherUrl })).json()).toEqual({ position: null })
    expect((await local.inject({ method: 'PUT', url: sharedUrl, payload: { ...latest, episodeId: '' } })).statusCode).toBe(400)

    await local.db.insert(dramaMembers).values({ dramaId: sharedId, userId: 'bob', role: 'viewer', createdAt: 1 })
    currentUser = 'bob'
    expect((await local.inject({ method: 'GET', url: sharedUrl })).json()).toEqual({ position: null })
    expect((await local.inject({ method: 'GET', url: otherUrl })).statusCode).toBe(404)
    expect((await local.inject({
      method: 'PUT', url: sharedUrl, payload: { ...first, userId: 'alice' },
    })).statusCode).toBe(204)
    expect((await local.inject({ method: 'GET', url: sharedUrl })).json()).toEqual({ position: first })

    currentUser = 'alice'
    expect((await local.inject({ method: 'GET', url: sharedUrl })).json()).toEqual({ position: latest })
  } finally {
    await local.close()
  }
})

test('PrincipalProvider 决定身份；成员权限约束剧目目录与嵌套调用', async () => {
  let currentUser = 'alice'
  let tenantRequestId = ''
  const principalProvider: PrincipalProvider = {
    resolve: async () => ({
      userId: currentUser,
      actorType: 'user',
      scopes: ['drama:read', 'drama:write'],
    }),
  }
  const local = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(join(tmp, 'assets-principals')),
    principalProvider,
  })
  try {
    local.addHook('onSend', async (request, _reply, payload) => {
      if (request.url === '/api/dramas/global/scenes3d') tenantRequestId = request.tenant?.requestId ?? ''
      return payload
    })
    const created = await local.inject({ method: 'POST', url: '/api/dramas', payload: { name: 'Alice 的剧目' } })
    expect(created.statusCode).toBe(201)
    const id = created.json().id
    const scene = await local.inject({
      method: 'POST',
      url: `/api/dramas/${id}/scenes3d`,
      payload: { name: 'Alice 的场景' },
    })
    expect(scene.statusCode).toBe(201)
    const sceneUrl = `/api/scenes3d/${scene.json().scene.id}`
    expect((await local.inject({ method: 'GET', url: '/api/dramas/global/scenes3d' })).statusCode).toBe(200)
    expect(tenantRequestId).not.toBe('')
    expect((await local.inject({
      method: 'GET',
      url: '/api/dramas',
      headers: { 'x-dreamloom-internal-principal': 'forged.signature' },
    })).json().dramas.map((drama: { id: string }) => drama.id)).toEqual([id])
    currentUser = 'bob'
    expect((await local.inject({ method: 'GET', url: '/api/dramas' })).json().dramas).toEqual([])
    expect((await local.inject({ method: 'GET', url: `/api/dramas/${id}/characters` })).statusCode).toBe(404)
    expect((await local.inject({ method: 'GET', url: sceneUrl })).statusCode).toBe(404)
    expect((await local.inject({ method: 'GET', url: `/api/dramas/${id}` })).statusCode).toBe(404)
    expect((await local.inject({ method: 'PATCH', url: `/api/dramas/${id}`, payload: { name: '越权重命名' } })).statusCode).toBe(404)

    await local.db.insert(dramaMembers).values({ dramaId: id, userId: 'bob', role: 'viewer', createdAt: Date.now() })
    expect((await local.inject({ method: 'GET', url: '/api/dramas' })).json().dramas.map((drama: { id: string }) => drama.id)).toEqual([id])
    expect((await local.inject({ method: 'GET', url: `/api/dramas/${id}` })).json().name).toBe('Alice 的剧目')
    expect((await local.inject({ method: 'GET', url: `/api/dramas/${id}/episode-outlines` })).statusCode).toBe(200)
    expect((await local.inject({ method: 'GET', url: sceneUrl })).statusCode).toBe(200)
    expect((await local.inject({ method: 'PATCH', url: `/api/dramas/${id}`, payload: { name: '越权重命名' } })).statusCode).toBe(403)
    expect((await local.inject({ method: 'DELETE', url: `/api/dramas/${id}` })).statusCode).toBe(403)
    expect((await local.inject({ method: 'GET', url: `/api/dramas/${id}/characters` })).statusCode).toBe(200)
    const denied = await local.inject({
      method: 'PUT', url: `/api/dramas/${id}/characters/character_bob`,
      payload: { id: 'character_bob', name: 'Bob', color: 'amber', createdAt: Date.now() },
    })
    expect(denied.statusCode).toBe(403)
    expect(denied.json().error.code).toBe('DRAMA_WRITE_FORBIDDEN')

    await local.db.update(dramaMembers).set({ role: 'editor' }).where(eq(dramaMembers.userId, 'bob'))
    expect((await local.inject({ method: 'GET', url: `/api/dramas/${id}/episode-outlines` })).statusCode).toBe(200)
    expect((await local.inject({ method: 'PATCH', url: `/api/dramas/${id}`, payload: { name: '越权重命名' } })).json().error.code).toBe('DRAMA_OWNER_REQUIRED')
    const deniedLanguage = await local.inject({
      method: 'PATCH', url: `/api/dramas/${id}`, payload: { primaryLanguage: 'ja' },
    })
    expect(deniedLanguage.statusCode).toBe(403)
    expect(deniedLanguage.json().error.code).toBe('DRAMA_OWNER_REQUIRED')
    expect((await local.inject({ method: 'DELETE', url: `/api/dramas/${id}` })).statusCode).toBe(403)
    const session = await local.inject({ method: 'POST', url: `/api/dramas/${id}/agent/sessions`, payload: {} })
    expect(session.statusCode).toBe(200)
    expect((await local.inject({ method: 'GET', url: `/api/dramas/${id}/agent/sessions` })).json().sessions).toHaveLength(1)

    currentUser = 'alice'
    expect((await local.inject({ method: 'GET', url: `/api/dramas/${id}/agent/sessions` })).json().sessions).toEqual([])
    const delegated = createInjectAgentApi(local, id, {
      principal: { userId: 'bob', actorType: 'user', scopes: ['drama:read', 'drama:write'] },
    })
    await local.db.update(dramaMembers).set({ role: 'viewer' }).where(eq(dramaMembers.userId, 'bob'))
    expect(await delegated.upsertCharacter({ id: 'denied', name: 'Denied', color: 'slate', createdAt: 1 }))
      .toMatchObject({ ok: false, status: 403 })
    await local.db.delete(dramaMembers).where(eq(dramaMembers.userId, 'bob'))
    expect(await delegated.listCharacters()).toMatchObject({ ok: false, status: 404 })
  } finally {
    await local.close()
  }
})
