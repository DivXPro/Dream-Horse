import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'

let app: FastifyInstance
let assetsDir: string
beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-assets-'))
  app = await buildServer({ dbPath: ':memory:', assetsDir })
})
afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

const character = {
  id: 'char_1',
  name: '陈默',
  color: 'slate',
  bio: '沉默的侦探',
  appearance: '瘦高，总穿一件旧风衣',
  age: 35,
  gender: 'male',
  occupation: '私家侦探',
  avatarAssetId: 'asset_1',
  createdAt: 1000,
}

const location = {
  id: 'loc_1',
  name: '旧码头',
  description: '废弃的货运码头',
  groupName: '城市',
  imageAssetId: 'asset_2',
  createdAt: 2000,
}

test('character round-trip via HTTP', async () => {
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/workspaces/w1/characters/char_1',
        payload: character,
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/characters' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ characters: [character] })
})

test('PUT /characters/:id upserts (overwrites existing row)', async () => {
  const put = await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w1/characters/char_1',
    payload: { ...character, name: '陈默（化名）', createdAt: 1001 },
  })
  expect(put.statusCode).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/characters' })
  expect(res.json().characters).toHaveLength(1)
  expect(res.json().characters[0].name).toBe('陈默（化名）')
  expect(res.json().characters[0].createdAt).toBe(1001)
})

test('DELETE /characters/:id removes the character', async () => {
  const del = await app.inject({
    method: 'DELETE',
    url: '/api/workspaces/w1/characters/char_1',
  })
  expect(del.statusCode).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/characters' })
  expect(res.json()).toEqual({ characters: [] })
})

test('PUT /characters/:id without color returns 400 INVALID_BODY', async () => {
  const { color: _color, ...noColor } = character
  const res = await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w1/characters/char_bad',
    payload: noColor,
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('INVALID_BODY')
})

test('location round-trip via HTTP', async () => {
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/workspaces/w1/locations/loc_1',
        payload: location,
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/locations' })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ locations: [location] })
})

test('PUT /locations/:id with unknown key returns 400 INVALID_BODY (strict schema)', async () => {
  const res = await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w1/locations/loc_bad',
    payload: { ...location, id: 'loc_bad', bogus: 1 },
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('INVALID_BODY')
})

test('DELETE /locations/:id removes the location', async () => {
  const del = await app.inject({
    method: 'DELETE',
    url: '/api/workspaces/w1/locations/loc_1',
  })
  expect(del.statusCode).toBe(204)
  const res = await app.inject({ method: 'GET', url: '/api/workspaces/w1/locations' })
  expect(res.json()).toEqual({ locations: [] })
})

test('character relation round-trip via HTTP', async () => {
  const relation = {
    id: 'rel_1',
    fromId: 'char_1',
    toId: 'char_2',
    label: '师徒',
    createdAt: 3000,
  }
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/workspaces/w1/characters/relations/rel_1',
        payload: relation,
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({
    method: 'GET',
    url: '/api/workspaces/w1/characters/relations',
  })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ relations: [relation] })

  const del = await app.inject({
    method: 'DELETE',
    url: '/api/workspaces/w1/characters/relations/rel_1',
  })
  expect(del.statusCode).toBe(204)
  const after = await app.inject({
    method: 'GET',
    url: '/api/workspaces/w1/characters/relations',
  })
  expect(after.json()).toEqual({ relations: [] })
})

test('PUT /characters/relations/:id with invalid body returns 400 INVALID_BODY', async () => {
  const res = await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w1/characters/relations/rel_bad',
    payload: { id: 'rel_bad', fromId: 'a' },
  })
  expect(res.statusCode).toBe(400)
  expect(res.json().error.code).toBe('INVALID_BODY')
})

test('PUT /characters/relations/:id keeps the path id on upsert conflict (body id ignored)', async () => {
  const body = { id: 'rel_body', fromId: 'a', toId: 'b', label: 'x', createdAt: 1 }
  const put = () =>
    app.inject({
      method: 'PUT',
      url: '/api/workspaces/w-pk/characters/relations/rel_path',
      payload: body,
    })
  expect((await put()).statusCode).toBe(204)
  expect((await put()).statusCode).toBe(204) // conflict path: must not rewrite the PK
  const res = await app.inject({
    method: 'GET',
    url: '/api/workspaces/w-pk/characters/relations',
  })
  expect(res.json()).toEqual({ relations: [{ ...body, id: 'rel_path' }] })
})

test('location relation round-trip via HTTP', async () => {
  const relation = {
    id: 'rel_2',
    fromId: 'loc_1',
    toId: 'loc_2',
    label: '毗邻',
    createdAt: 4000,
  }
  expect(
    (
      await app.inject({
        method: 'PUT',
        url: '/api/workspaces/w1/locations/relations/rel_2',
        payload: relation,
      })
    ).statusCode,
  ).toBe(204)
  const res = await app.inject({
    method: 'GET',
    url: '/api/workspaces/w1/locations/relations',
  })
  expect(res.statusCode).toBe(200)
  expect(res.json()).toEqual({ relations: [relation] })

  const del = await app.inject({
    method: 'DELETE',
    url: '/api/workspaces/w1/locations/relations/rel_2',
  })
  expect(del.statusCode).toBe(204)
})

test('entities are isolated per workspace', async () => {
  await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w-iso/characters/char_iso',
    payload: { ...character, id: 'char_iso' },
  })
  await app.inject({
    method: 'PUT',
    url: '/api/workspaces/w-iso/characters/relations/rel_iso',
    payload: { id: 'rel_iso', fromId: 'a', toId: 'b', label: 'x', createdAt: 1 },
  })
  const chars = await app.inject({ method: 'GET', url: '/api/workspaces/w-other/characters' })
  expect(chars.json()).toEqual({ characters: [] })
  const rels = await app.inject({
    method: 'GET',
    url: '/api/workspaces/w-other/characters/relations',
  })
  expect(rels.json()).toEqual({ relations: [] })
  const locs = await app.inject({ method: 'GET', url: '/api/workspaces/w-other/locations' })
  expect(locs.json()).toEqual({ locations: [] })
})
