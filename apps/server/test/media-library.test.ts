import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bytesToBase64, createDramaSession, snapshotRowFromSession } from '@dreamloom/script-core'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import {
  assets, dramaMembers, dramaSnapshot, dramaUpdates, entityImageVersions, imageGenJobs,
  mediaDirectoryEntries, mediaEntryAssets, videoGenJobs, videoProviderResources,
} from '../src/db/schema.js'
import { registerDrama } from '../src/tenancy.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { deleteReleasedObject, storeAsset, videoPreviewFrameAssetId } from '../src/storage/assets.js'

let app: FastifyInstance
let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dreamloom-media-'))
  app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(directory),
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
  for (const id of ['main', 'top', 'foreign']) await app.storage.put(id, Buffer.from(id), 'image/png')
})

afterEach(async () => {
  await app?.close()
  await rm(directory, { recursive: true, force: true })
})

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
  await app.storage.put('clip', Buffer.from('clip bytes'), 'video/webm')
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

const removeEntries = (entryIds: string[], userId = 'alice') => app.inject({
  method: 'DELETE', url: url + '/entries', headers: { 'x-test-user': userId }, payload: { entryIds },
})

test('deleting a set clears every directory and only reaps members absent from other entries', async () => {
  const members = [{ assetId: 'main' }, { assetId: 'top' }]
  const group = (await collect(members, 'sets')).json().id
  await collect(members, 'shots')
  const single = (await collect([members[0]!])).json().id
  expect((await removeEntries([group])).json()).toEqual({ removed: 1, deleted: 1, retained: 1, failed: 0 })
  expect(await app.db.select().from(mediaDirectoryEntries)).toEqual([])
  expect(await app.db.select().from(mediaEntryAssets)).toMatchObject([{ entryId: single, assetId: 'main' }])
  expect(await app.storage.get('main')).toEqual(Buffer.from('main'))
  expect(await app.storage.get('top')).toBeNull()
  expect((await app.inject('/api/dramas/source/assets/top')).statusCode).toBe(404)
})

test('deduplicates selected members and protects other users and inaccessible projects', async () => {
  const group = (await collect([{ assetId: 'main' }, { assetId: 'top' }])).json().id
  const single = (await collect([{ assetId: 'main' }])).json().id
  const other = (await app.inject({
    method: 'POST', url: collectUrl, headers: { 'x-test-user': 'bob' },
    payload: { title: '共用', members: [{ assetId: 'top' }] },
  })).json().id
  expect((await removeEntries([])).statusCode).toBe(400)
  expect((await removeEntries([group, other])).statusCode).toBe(404)
  expect((await app.inject(url)).json().entries).toHaveLength(2)
  expect((await removeEntries([group, single, group])).json()).toEqual({ removed: 2, deleted: 1, retained: 1, failed: 0 })
  expect(await app.storage.get('main')).toBeNull()
  expect(await app.storage.get('top')).toEqual(Buffer.from('top'))
  await app.db.delete(dramaMembers).where(and(eq(dramaMembers.dramaId, 'source'), eq(dramaMembers.userId, 'bob')))
  expect((await removeEntries([other], 'bob')).statusCode).toBe(404)
  expect(await app.storage.get('top')).toEqual(Buffer.from('top'))
})

test('checks restored cross-project references including incremental changes, not superseded snapshot values', async () => {
  const shot = { id: 'shot_1', sceneId: 'scene_1', episodeId: 'episode_1', order: 0, description: '', createdAt: 1 }
  const session = createDramaSession({
    dramaId: 'other', episodes: {}, shots: { shot_1: { ...shot, assetId: 'main' } },
  })
  const row = snapshotRowFromSession(session)
  await app.db.insert(dramaSnapshot).values({
    ...row, version: bytesToBase64(row.version), snapshotBytes: bytesToBase64(row.snapshotBytes),
  })
  session.upsertShot({ ...shot, assetId: 'drama-asset:source/top' })
  await app.db.insert(dramaUpdates).values({
    dramaId: 'other', sequence: 1, bytes: bytesToBase64(session.exportUpdateFrom(row.version)), createdAt: 2,
  })
  const propUrl = '/api/dramas/source/props/prop_1'
  expect((await app.inject({
    method: 'PUT', url: propUrl, payload: { id: 'prop_1', name: '道具', imageAssetId: 'top', createdAt: 1 },
  })).statusCode).toBe(204)
  const group = (await collect([{ assetId: 'main' }, { assetId: 'top' }])).json().id
  expect((await removeEntries([group])).json()).toEqual({ removed: 1, deleted: 1, retained: 1, failed: 0 })
  expect(await app.storage.get('main')).toBeNull()
  expect((await app.inject({ method: 'DELETE', url: propUrl })).statusCode).toBe(204)
  expect((await app.inject({ method: 'DELETE', url: '/api/dramas/source/assets/top' })).statusCode).toBe(409)
  expect(await app.storage.get('top')).toEqual(Buffer.from('top'))
})

test('unresolved incremental dependencies prevent cleanup until the missing operations arrive', async () => {
  const shot = { id: 'shot_1', sceneId: 'scene_1', episodeId: 'episode_1', order: 0, description: '', createdAt: 1 }
  const session = createDramaSession({ dramaId: 'source', episodes: {} })
  session.upsertShot(shot)
  const baseline = session.exportUpdate()
  const version = session.getVersionBytes()
  session.upsertShot({ ...shot, assetId: 'top' })
  const update = session.exportUpdateFrom(version)
  await app.db.insert(dramaUpdates).values({
    dramaId: 'source', sequence: 1, bytes: bytesToBase64(update), createdAt: 1,
  })
  const group = [{ assetId: 'main' }, { assetId: 'top' }]
  const first = (await collect(group)).json().id
  expect((await removeEntries([first])).json()).toEqual({ removed: 1, deleted: 0, retained: 2, failed: 0 })
  await app.db.insert(dramaUpdates).values({
    dramaId: 'source', sequence: 2, bytes: bytesToBase64(baseline), createdAt: 2,
  })
  const retry = (await collect(group)).json().id
  expect((await removeEntries([retry])).json()).toEqual({ removed: 1, deleted: 1, retained: 1, failed: 0 })
  expect(await app.storage.get('main')).toBeNull()
  expect(await app.storage.get('top')).toEqual(Buffer.from('top'))
})

test('an earlier cleanup cannot delete a newly reimported object with the same id', async () => {
  await app.db.delete(assets).where(eq(assets.id, 'top'))
  const upload = storeAsset(app, {
    dramaId: 'source', type: 'production_image', assetId: 'top', buffer: Buffer.from('new'), mimeType: 'image/png',
  })
  const cleanup = deleteReleasedObject(app.db, app.storage, 'top')
  await upload
  expect(await cleanup).toBe(false)
  expect(await app.storage.get('top')).toEqual(Buffer.from('new'))
})

test('keeps files when a document cannot be restored', async () => {
  await app.db.insert(dramaUpdates).values({ dramaId: 'source', sequence: 1, bytes: 'AAAA', createdAt: 1 })
  const id = (await collect([{ assetId: 'top' }])).json().id
  expect((await removeEntries([id])).json()).toEqual({ removed: 1, deleted: 0, retained: 1, failed: 0 })
  expect(await app.storage.get('top')).toEqual(Buffer.from('top'))
})

test('protects image versions, generation inputs and outputs, and provider resources', async () => {
  for (const assetId of ['input', 'provider', 'video-input']) {
    await storeAsset(app, { dramaId: 'source', type: 'production_image', assetId, buffer: Buffer.from(assetId), mimeType: 'image/png' })
  }
  await app.db.insert(entityImageVersions).values({
    dramaId: 'source', userId: 'alice', assetId: 'top', slot: 'set_scout', entityId: 'set_1',
  })
  const job = { dramaId: 'source', provider: 'test', status: 'succeeded' as const, createdAt: 1, updatedAt: 2 }
  await app.db.insert(imageGenJobs).values({
    ...job, id: 'job_1', requestJson: { referenceAssetIds: ['input'] }, assetIdsJson: ['main'],
  })
  await app.db.insert(videoGenJobs).values({
    ...job, id: 'job_2', requestJson: { referenceImageAssetIds: ['video-input'] },
  })
  await app.db.insert(videoProviderResources).values({
    ...job, id: 'resource', name: 'subject', kind: 'subject', sourceAssetIdsJson: ['provider'],
  })
  const members = ['main', 'top', 'input', 'provider', 'video-input'].map((assetId) => ({ assetId }))
  const id = (await collect(members)).json().id
  expect((await removeEntries([id])).json()).toEqual({ removed: 1, deleted: 0, retained: 5, failed: 0 })
  for (const { assetId } of members) expect(await app.storage.get(assetId)).toEqual(Buffer.from(assetId))
})

test('deletes orphaned production videos and their unused previews, preserving separately collected frames', async () => {
  const { assetId } = await storeAsset(app, {
    dramaId: 'source', type: 'production_video', buffer: Buffer.from('clip'), mimeType: 'video/mp4',
  })
  const preview = (position: number) => storeAsset(app, {
    dramaId: 'source', type: 'video_preview_frame', assetId: videoPreviewFrameAssetId(assetId, position),
    sourceVideoAssetId: assetId, buffer: Buffer.from('frame'), mimeType: 'image/jpeg',
  })
  const first = await preview(0.1)
  const last = await preview(0.9)
  await collect([first])
  const video = (await collect([{ assetId }])).json().id
  expect((await removeEntries([video])).json()).toEqual({ removed: 1, deleted: 1, retained: 0, failed: 0 })
  expect(await app.storage.get(assetId)).toBeNull()
  expect(await app.storage.get(last.assetId)).toBeNull()
  expect(await app.storage.get(first.assetId)).toEqual(Buffer.from('frame'))
})

test('reports an object deletion failure independently of other files in the same batch', async () => {
  const id = (await collect([{ assetId: 'main' }, { assetId: 'top' }])).json().id
  await app.storage.delete('main')
  await mkdir(join(directory, 'main'))
  expect((await removeEntries([id])).json()).toEqual({ removed: 1, deleted: 1, retained: 0, failed: 1 })
  expect((await app.inject(url)).json().entries).toEqual([])
  expect(await app.storage.get('top')).toBeNull()
})
