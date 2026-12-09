import { afterEach, beforeEach, expect, test } from 'vitest'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { assets, dramaMembers } from '../src/db/schema.js'
import { registerDrama } from '../src/tenancy.js'
import type { ObjectStorage } from '../src/storage/types.js'

let app: FastifyInstance
let files: Map<string, Buffer>

beforeEach(async () => {
  files = new Map()
  const storage: ObjectStorage = {
    async put(key, data) { files.set(key, data) },
    async get(key) { return files.get(key) ?? null },
    async delete(key) { files.delete(key) },
    async presignedGetUrl() { return null },
  }
  app = await buildServer({
    dbPath: ':memory:',
    assetStorage: storage,
    principalProvider: {
      async resolve(request) {
        return { userId: String(request.headers['x-test-user'] ?? 'alice'), actorType: 'user', scopes: [] }
      },
    },
  })
  await registerDrama(app.db, 'source', '雾港', 'alice')
  await registerDrama(app.db, 'other', '夜航', 'bob')
  await app.db.insert(dramaMembers).values({ dramaId: 'source', userId: 'bob', role: 'editor', createdAt: 1 })
  await app.db.insert(assets).values([
    { id: 'main', dramaId: 'source', type: 'set_image', mimeType: 'image/png', createdAt: 1 },
    { id: 'top', dramaId: 'source', type: 'set_image', mimeType: 'image/png', createdAt: 2 },
    { id: 'foreign', dramaId: 'other', type: 'set_image', mimeType: 'image/png', createdAt: 3 },
  ])
  for (const id of ['main', 'top', 'foreign']) files.set(id, Buffer.from(id))
})

afterEach(async () => { await app?.close() })

const url = '/api/media-library'
const collectUrl = '/api/dramas/source/media-library'
const collect = (members: { assetId: string; role?: string }[], directoryId?: string) =>
  app.inject({ method: 'POST', url: collectUrl, payload: { title: '旧车站', members, directoryId } })

test('lists recommended directories, lets users manage their own, and deduplicates collection across directories', async () => {
  expect((await app.inject(url)).json().directories.map((item: { id: string }) => item.id)).toEqual(
    ['characters', 'sets', 'style', 'shots', 'audio'],
  )
  const created = await app.inject({ method: 'POST', url: url + '/directories', payload: { name: '雨夜' } })
  expect(created.statusCode).toBe(201)
  const { id } = created.json()
  const group = [{ assetId: 'main', role: 'main' }, { assetId: 'top', role: 'top_view' }]
  const first = await collect(group, id)
  const repeated = await collect(group, 'sets')
  const single = await collect([{ assetId: 'main', role: 'main' }])
  expect([first.statusCode, repeated.statusCode, single.statusCode]).toEqual([201, 201, 201])
  expect(repeated.json().id).toBe(first.json().id)
  const entries = (await app.inject(url)).json().entries
  const kit = entries.find((entry: { id: string }) => entry.id === first.json().id)
  expect(kit).toMatchObject({ dramaId: 'source', dramaName: '雾港', members: group })
  expect(kit.directoryIds).toEqual(expect.arrayContaining([id, 'sets']))
  expect(entries).toHaveLength(2)
  const bob = (await app.inject({ url, headers: { 'x-test-user': 'bob' } })).json()
  expect(bob.entries).toEqual([])
  expect(bob.directories).not.toContainEqual(expect.objectContaining({ id }))
  expect((await app.inject({ method: 'DELETE', url: url + '/directories/' + id })).statusCode).toBe(204)
  expect((await app.inject(url)).json().entries.find((entry: { id: string }) => entry.id === kit.id).directoryIds).toEqual(['sets'])
})

test('collects into multiple directories in one request and only shows covers from accessible dramas', async () => {
  const payload = { title: '旧车站', members: [{ assetId: 'main' }], directoryIds: ['sets', 'no-such-directory'] }
  expect((await app.inject({ method: 'POST', url: collectUrl, payload })).statusCode).toBe(404)
  expect((await app.inject(url)).json().entries).toEqual([])

  expect((await app.inject({ method: 'POST', url: collectUrl, payload: {
    ...payload, directoryIds: ['sets', 'shots'],
  } })).statusCode).toBe(201)
  expect((await app.inject(url)).json().entries[0].directoryIds).toEqual(expect.arrayContaining(['sets', 'shots']))
  const directoryUrl = url + '/directories'
  expect((await app.inject(directoryUrl)).json().directories.find(({ id }: { id: string }) => id === 'sets').cover)
    .toEqual({ dramaId: 'source', assetId: 'main' })
  await app.db.delete(dramaMembers).where(and(eq(dramaMembers.dramaId, 'source'), eq(dramaMembers.userId, 'alice')))
  expect((await app.inject(directoryUrl)).json().directories.find(({ id }: { id: string }) => id === 'sets').cover).toBeUndefined()
})

test('rejects cross-drama assets, preserves collected bytes and checks source membership on reads', async () => {
  expect((await collect([{ assetId: 'main' }, { assetId: 'foreign' }])).statusCode).toBe(404)
  expect((await app.inject(url)).json().entries).toEqual([])
  expect((await collect([{ assetId: 'main' }])).statusCode).toBe(201)
  expect((await app.inject({ method: 'DELETE', url: '/api/dramas/source/assets/main' })).statusCode).toBe(409)
  expect((await app.inject('/api/dramas/source/assets/main')).body).toBe('main')
  await app.db.delete(dramaMembers).where(and(eq(dramaMembers.dramaId, 'source'), eq(dramaMembers.userId, 'alice')))
  expect((await app.inject(url)).json().entries).toEqual([])
})

test('collects a single video and only lists it in video-aware media catalogs', async () => {
  await app.db.insert(assets).values({
    id: 'clip', dramaId: 'source', type: 'production_video', mimeType: 'video/webm', createdAt: 4,
  })
  expect((await collect([{ assetId: 'main' }, { assetId: 'clip' }])).statusCode).toBe(400)
  const video = await collect([{ assetId: 'clip' }], 'shots')
  expect(video.statusCode).toBe(201)
  expect((await collect([{ assetId: 'main' }])).statusCode).toBe(201)
  expect((await app.inject(url)).json().entries.map(({ kind }: { kind: string }) => kind)).toEqual(['image'])
  expect((await app.inject(url + '?kind=video')).json().entries).toEqual([
    expect.objectContaining({ id: video.json().id, kind: 'video', members: [expect.objectContaining({ assetId: 'clip' })], directoryIds: ['shots'] }),
  ])
  expect((await app.inject(url + '?kind=all')).json().entries.map(({ kind }: { kind: string }) => kind).sort()).toEqual(['image', 'video'])
  expect((await app.inject({ url: url + '?kind=video', headers: { 'x-test-user': 'bob' } })).json().entries).toEqual([])
})

test('imports a selected library member and reuses its asset in the source drama', async () => {
  const entry = await collect([{ assetId: 'main' }, { assetId: 'top' }])
  const importMember = (assetId: string) => app.inject({
    method: 'POST', url: collectUrl + '/import', payload: { entryId: entry.json().id, assetId },
  })
  const imported = await importMember('top')
  expect(imported.statusCode).toBe(200)
  expect(imported.json()).toEqual({ assetId: 'top', kind: 'image' })
  expect((await importMember('foreign')).statusCode).toBe(404)
})

test('copies an accessible video into the destination drama once and checks library ownership and membership', async () => {
  await app.db.insert(assets).values({
    id: 'clip', dramaId: 'source', type: 'production_video', mimeType: 'video/webm', createdAt: 4,
  })
  files.set('clip', Buffer.from('clip bytes'))
  await app.db.insert(dramaMembers).values({ dramaId: 'other', userId: 'alice', role: 'editor', createdAt: 1 })
  const entry = await collect([{ assetId: 'clip' }])
  const importVideo = (user: string) => app.inject({
    method: 'POST', url: '/api/dramas/other/media-library/import', headers: { 'x-test-user': user },
    payload: { entryId: entry.json().id, assetId: 'clip' },
  })
  const imported = await importVideo('alice')
  expect(imported.statusCode).toBe(201)
  const { assetId, kind } = imported.json()
  expect(kind).toBe('video')
  expect(assetId).not.toBe('clip')
  const bytes = await app.inject({ url: `/api/dramas/other/assets/${assetId}`, headers: { range: 'bytes=0-3' } })
  expect(bytes.statusCode).toBe(206)
  expect(bytes.headers['content-type']).toBe('video/webm')
  expect(bytes.body).toBe('clip')
  expect((await importVideo('alice')).json()).toEqual({ assetId, kind })
  expect((await importVideo('bob')).statusCode).toBe(404)
  await app.db.delete(dramaMembers).where(and(eq(dramaMembers.dramaId, 'source'), eq(dramaMembers.userId, 'alice')))
  expect((await importVideo('alice')).statusCode).toBe(404)
})
