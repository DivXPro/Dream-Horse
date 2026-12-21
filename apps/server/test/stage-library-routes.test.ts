import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { StageBlobRef, StageLibraryEntry } from '@dreamloom/script-core'
import { buildServer } from '../src/server.js'
import {
  scene3dAuthorities,
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
} from '../src/db/schema.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { ObjectStorage } from '../src/storage/types.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

let app: FastifyInstance
let storage: ObjectStorage
let assetsDir: string

beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'dreamloom-test-stage-library-'))
  storage = createLocalObjectStorage(assetsDir)
  app = await buildServer({ dbPath: ':memory:', assetStorage: storage })
  await registerTestDramas(app, ['w1', 'w2', 'w-life', 'w-scene'])
})

afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

function multipartPayload(data: Buffer) {
  const boundary = '----dreamloom-stage-library-test-boundary'
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\n` +
        'Content-Disposition: form-data; name="file"; filename="stage.bin"\r\n' +
        'Content-Type: application/octet-stream\r\n\r\n',
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return { body, contentType: `multipart/form-data; boundary=${boundary}` }
}

async function upload(dramaId: string, data: Buffer) {
  const { body, contentType } = multipartPayload(data)
  const response = await app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/stage-library/blobs`,
    headers: { 'content-type': contentType },
    payload: body,
  })
  expect(response.statusCode).toBe(200)
  return response.json().blobId as string
}

function libraryEntry(id: string, overrides: Record<string, unknown> = {}): StageLibraryEntry {
  return {
    id,
    kind: 'model',
    name: `Entry ${id}`,
    blobId: `blob-for-${id}`,
    thumbnailId: `thumbnail-for-${id}`,
    metadata: { nested: true },
    ...overrides,
  }
}

async function putEntry(
  dramaId: string,
  entry: StageLibraryEntry,
  blobRefs: StageBlobRef[] = [],
) {
  return app.inject({
    method: 'PUT',
    url: `/api/dramas/${dramaId}/stage-library/entries/${entry.id}`,
    payload: { entry, blobRefs },
  })
}

async function createScene(dramaId: string, name: string) {
  const response = await app.inject({
    method: 'POST',
    url: `/api/dramas/${dramaId}/scenes3d`,
    payload: { name },
  })
  expect(response.statusCode).toBe(201)
  return response.json().scene
}

test('identical bytes dedupe to one content-addressed row and object', async () => {
  const bytes = Buffer.from('stage-dedupe-bytes')
  const expectedId = createHash('sha256').update(bytes).digest('hex')
  const first = await upload('w1', bytes)
  const second = await upload('w1', bytes)

  expect(first).toBe(expectedId)
  expect(second).toBe(first)
  expect(await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, first))).toHaveLength(1)
  expect((await storage.get(`stage/${first}`))?.equals(bytes)).toBe(true)
})

test('entry round-trip preserves the complete LibraryEntry and filters by kind', async () => {
  const entry = libraryEntry('entry-round-trip')
  const written = await putEntry('w1', entry)
  expect(written.statusCode).toBe(204)

  const read = await app.inject({
    method: 'GET',
    url: '/api/dramas/w1/stage-library/entries/entry-round-trip',
  })
  expect(read.statusCode).toBe(200)
  expect(read.json().entry).toEqual(entry)

  const models = await app.inject({
    method: 'GET',
    url: '/api/dramas/w1/stage-library/entries?kind=model',
  })
  expect(models.statusCode).toBe(200)
  expect(models.json().entries).toContainEqual(entry)
  const poses = await app.inject({
    method: 'GET',
    url: '/api/dramas/w1/stage-library/entries?kind=pose',
  })
  expect(poses.json().entries).not.toContainEqual(entry)
})

test('global entries are readable from any drama but cannot be overwritten', async () => {
  const entry = libraryEntry('entry-global', { kind: 'animation' })
  const now = Date.now()
  await app.db.insert(scene3dLibraryEntries).values({
    id: entry.id,
    dramaId: 'global',
    kind: entry.kind,
    name: entry.name,
    scope: 'global',
    entryJson: entry,
    createdAt: now,
    updatedAt: now,
  })

  const listed = await app.inject({
    method: 'GET',
    url: '/api/dramas/w2/stage-library/entries?kind=animation',
  })
  expect(listed.statusCode).toBe(200)
  expect(listed.json().entries).toContainEqual(entry)
  const globalCatalog = await app.inject({
    method: 'GET',
    url: '/api/dramas/global/stage-library/entries?kind=animation',
  })
  expect(globalCatalog.statusCode).toBe(200)
  expect(globalCatalog.json().entries).toContainEqual(entry)
  const own = libraryEntry('local-motion', { kind: 'animation' })
  expect((await putEntry('w2', own)).statusCode).toBe(204)
  const project = await app.inject({
    method: 'GET', url: '/api/dramas/w2/stage-library/entries?kind=animation&scope=drama',
  })
  expect(project.json().entries).toEqual([own])
  const read = await app.inject({
    method: 'GET',
    url: '/api/dramas/w2/stage-library/entries/entry-global',
  })
  expect(read.statusCode).toBe(200)
  expect(read.json().entry).toEqual(entry)

  const overwritten = await putEntry('w2', libraryEntry(entry.id, { name: 'Overwrite' }))
  expect(overwritten.statusCode).toBe(409)
  expect(overwritten.json().error.code).toBe('GLOBAL_ENTRY_READONLY')
  const after = await app.inject({
    method: 'GET',
    url: '/api/dramas/w2/stage-library/entries/entry-global',
  })
  expect(after.json().entry).toEqual(entry)
})

test('private blob GET is reference-scoped and returns 404 across dramas', async () => {
  const blobId = await upload('w1', Buffer.from('private-stage-model'))
  const entry = libraryEntry('entry-private', { blobId })
  expect((await putEntry('w1', entry, [{ blobId, role: 'model' }])).statusCode).toBe(204)

  const own = await app.inject({
    method: 'GET',
    url: `/api/dramas/w1/stage-library/blobs/${blobId}`,
  })
  expect(own.statusCode).toBe(200)
  expect(own.rawPayload.equals(Buffer.from('private-stage-model'))).toBe(true)
  expect(own.headers['content-type']).toBe('application/octet-stream')

  const other = await app.inject({
    method: 'GET',
    url: `/api/dramas/w2/stage-library/blobs/${blobId}`,
  })
  expect(other.statusCode).toBe(404)
})

test('a globally referenced blob is readable from another drama', async () => {
  const blobId = await upload('w1', Buffer.from('global-stage-model'))
  const entry = libraryEntry('entry-global-blob', { blobId })
  const now = Date.now()
  await app.db.insert(scene3dLibraryEntries).values({
    id: entry.id,
    dramaId: 'global',
    kind: entry.kind,
    name: entry.name,
    scope: 'global',
    entryJson: entry,
    blobRefsJson: [{ blobId, role: 'model' }],
    createdAt: now,
    updatedAt: now,
  })
  await app.db.insert(scene3dWriteOperations).values({
    id: 'test-global-operation',
    dramaId: 'global',
    ownerType: 'library_entry',
    ownerId: entry.id,
    state: 'committed',
    createdAt: now,
  })
  await app.db.insert(scene3dBlobRefs).values({
    dramaId: 'global',
    ownerType: 'library_entry',
    ownerId: entry.id,
    blobId,
    role: 'model',
    operationId: 'test-global-operation',
    createdAt: now,
  })

  const response = await app.inject({
    method: 'GET',
    url: `/api/dramas/w2/stage-library/blobs/${blobId}`,
  })
  expect(response.statusCode).toBe(200)
  expect(response.rawPayload.equals(Buffer.from('global-stage-model'))).toBe(true)
})

test('rig aliases round-trip and replace aliases for the same rig', async () => {
  const empty = await app.inject({
    method: 'GET',
    url: '/api/dramas/w2/stage-library/rig-aliases',
  })
  expect(empty.statusCode).toBe(200)
  expect(empty.json()).toEqual({ aliases: [] })

  const humanoid = { rig: 'humanoid', bones: { Root: 'Hips', Head: 'head' } }
  const quadruped = { rig: 'quadruped', bones: { Root: 'pelvis' } }
  for (const alias of [humanoid, quadruped]) {
    const response = await app.inject({
      method: 'PUT',
      url: `/api/dramas/w2/stage-library/rig-aliases/${alias.rig}`,
      payload: alias,
    })
    expect(response.statusCode).toBe(204)
  }
  const replacement = { rig: 'humanoid', bones: { Root: 'hips' } }
  expect((await app.inject({
    method: 'PUT',
    url: '/api/dramas/w2/stage-library/rig-aliases/humanoid',
    payload: replacement,
  })).statusCode).toBe(204)

  const read = await app.inject({
    method: 'GET',
    url: '/api/dramas/w2/stage-library/rig-aliases',
  })
  expect(read.statusCode).toBe(200)
  expect(read.json().aliases).toHaveLength(2)
  expect(read.json().aliases).toContainEqual(replacement)
  expect(read.json().aliases).toContainEqual(quadruped)
})

test('entry deletion preserves shared blobs and reaps the final reference', async () => {
  const blobId = await upload('w-life', Buffer.from('shared-life-cycle'))
  const first = libraryEntry('entry-life-a', { blobId })
  const second = libraryEntry('entry-life-b', { blobId })
  expect((await putEntry('w-life', first, [{ blobId, role: 'model' }])).statusCode).toBe(204)
  expect((await putEntry('w-life', second, [{ blobId, role: 'model' }])).statusCode).toBe(204)

  const inUse = await app.inject({
    method: 'DELETE',
    url: `/api/dramas/w-life/stage-library/blobs/${blobId}`,
  })
  expect(inUse.statusCode).toBe(409)
  expect(inUse.json().error.code).toBe('ASSET_IN_USE')

  expect((await app.inject({
    method: 'DELETE',
    url: '/api/dramas/w-life/stage-library/entries/entry-life-a',
  })).statusCode).toBe(204)
  expect(await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, blobId))).toHaveLength(1)
  expect(await storage.get(`stage/${blobId}`)).not.toBeNull()

  expect((await app.inject({
    method: 'DELETE',
    url: '/api/dramas/w-life/stage-library/entries/entry-life-b',
  })).statusCode).toBe(204)
  expect(await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, blobId))).toHaveLength(0)
  expect(await storage.get(`stage/${blobId}`)).toBeNull()
})

test('scene PUT derives only visible texture references and reaps removed references', async () => {
  const ownBlobId = await upload('w-scene', Buffer.from('scene-texture'))
  const privateBlobId = await upload('w2', Buffer.from('other-drama-texture'))
  const scene = await createScene('w-scene', 'Texture references')
  const state = {
    direct: ownBlobId,
    nested: JSON.stringify({ texture: ownBlobId, private: privateBlobId }),
  }
  const saved = await app.inject({
    method: 'PUT',
    url: `/api/dramas/w-scene/scenes3d/${scene.id}`,
    payload: { name: scene.name, state, expectedRevision: 1 },
  })
  expect(saved.statusCode).toBe(200)

  const refs = await app.db
    .select()
    .from(scene3dBlobRefs)
    .where(and(
      eq(scene3dBlobRefs.ownerType, 'scene'),
      eq(scene3dBlobRefs.ownerId, scene.id),
    ))
  expect(refs).toHaveLength(1)
  expect(refs[0]).toMatchObject({
    dramaId: 'w-scene',
    blobId: ownBlobId,
    role: 'texture',
  })

  const cleared = await app.inject({
    method: 'PUT',
    url: `/api/dramas/w-scene/scenes3d/${scene.id}`,
    payload: { name: scene.name, state: null, expectedRevision: 2 },
  })
  expect(cleared.statusCode).toBe(200)
  expect(await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, ownBlobId))).toHaveLength(0)
  expect(await storage.get(`stage/${ownBlobId}`)).toBeNull()
  expect(await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, privateBlobId))).toHaveLength(1)
})

test('entry DELETE refuses to break a scene dependency', async () => {
  const entry = libraryEntry('entry-scene-dependency')
  expect((await putEntry('w-scene', entry)).statusCode).toBe(204)
  const scene = await createScene('w-scene', 'Library dependency')
  const saved = await app.inject({
    method: 'PUT',
    url: `/api/dramas/w-scene/scenes3d/${scene.id}`,
    payload: {
      name: scene.name,
      state: { placement: entry.id },
      expectedRevision: 1,
    },
  })
  expect(saved.statusCode).toBe(200)

  const deleted = await app.inject({
    method: 'DELETE',
    url: `/api/dramas/w-scene/stage-library/entries/${entry.id}`,
  })
  expect(deleted.statusCode).toBe(409)
  expect(deleted.json().error.code).toBe('ASSET_IN_USE')
  expect((await app.inject({
    method: 'GET',
    url: `/api/dramas/w-scene/stage-library/entries/${entry.id}`,
  })).statusCode).toBe(200)
})

test('entry PUT refuses to overwrite a library entry referenced by a protocol 4 scene', async () => {
  const entry = libraryEntry('entry-scene-put-dependency')
  expect((await putEntry('w-scene', entry)).statusCode).toBe(204)
  const scene = await createScene('w-scene', 'Library put dependency')
  const saved = await app.inject({
    method: 'PUT',
    url: `/api/dramas/w-scene/scenes3d/${scene.id}`,
    payload: { name: scene.name, state: { placement: entry.id }, expectedRevision: 1 },
  })
  expect(saved.statusCode).toBe(200)
  await app.db.insert(scene3dAuthorities).values({
    sceneId: scene.id, dramaId: 'w-scene', userId: 'tester',
    backupJson: {} as never, createdAt: Date.now(),
  })

  const overwritten = await putEntry('w-scene', { ...entry, name: 'Changed' })
  expect(overwritten.statusCode).toBe(409)
  expect(overwritten.json().error.code).toBe('ASSET_IN_USE')
  const read = await app.inject({
    method: 'GET',
    url: `/api/dramas/w-scene/stage-library/entries/${entry.id}`,
  })
  expect(read.json().entry).toEqual(entry)
  expect(await app.db.select().from(scene3dWriteOperations).where(
    eq(scene3dWriteOperations.ownerId, entry.id),
  )).toHaveLength(1)
})

test('stage routes do not use SQLite-only query terminators', () => {
  for (const file of ['stage.ts', 'stageLibrary.ts']) {
    const source = readFileSync(new URL(`../src/routes/${file}`, import.meta.url), 'utf8')
    expect(source).not.toMatch(/\.(?:run|all)\s*\(/)
  }
})

test('cross-drama dedupe grants the second uploader a private reference', async () => {
  const bytes = Buffer.from('cross-drama-dedupe-attach')
  const first = await upload('w1', bytes)
  const second = await upload('w2', bytes)
  expect(second).toBe(first)

  const entry = libraryEntry('entry-cross-drama-dedupe', { blobId: second })
  expect((await putEntry('w2', entry, [{ blobId: second, role: 'model' }])).statusCode).toBe(204)
  const own = await app.inject({
    method: 'GET',
    url: `/api/dramas/w2/stage-library/blobs/${second}`,
  })
  expect(own.statusCode).toBe(200)
  expect(own.rawPayload.equals(bytes)).toBe(true)

  const ungranted = await app.inject({
    method: 'GET',
    url: `/api/dramas/w-life/stage-library/blobs/${second}`,
  })
  expect(ungranted.statusCode).toBe(404)
})

test('blob foreign keys prevent referenced rows from being deleted', async () => {
  const blobId = await upload('w-life', Buffer.from('blob-delete-race-constraint'))
  const entry = libraryEntry('entry-blob-delete-race', { blobId })
  expect((await putEntry('w-life', entry, [{ blobId, role: 'model' }])).statusCode).toBe(204)

  await expect(
    app.db.delete(scene3dBlobs).where(eq(scene3dBlobs.id, blobId)),
  ).rejects.toThrow()
  expect(await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, blobId))).toHaveLength(1)
})

test('normalized scene dependencies constrain deletion and reject missing entries', async () => {
  const schema = await import('../src/db/schema.js')
  const dependencies = (schema as Record<string, any>).scene3dSceneLibraryEntries
  expect(dependencies).toBeDefined()
  if (!dependencies) return

  const entry = libraryEntry('entry-normalized-dependency')
  expect((await putEntry('w-scene', entry)).statusCode).toBe(204)
  const scene = await createScene('w-scene', 'Normalized dependency')
  await app.db.insert(scene3dWriteOperations).values([
    {
      id: 'test-operation',
      dramaId: 'w-scene',
      ownerType: 'scene',
      ownerId: scene.id,
      createdAt: Date.now(),
    },
    {
      id: 'test-missing-operation',
      dramaId: 'w-scene',
      ownerType: 'scene',
      ownerId: scene.id,
      createdAt: Date.now(),
    },
  ])
  await app.db.insert(dependencies).values({
    dramaId: 'w-scene',
    sceneId: scene.id,
    entryId: entry.id,
    operationId: 'test-operation',
    createdAt: Date.now(),
  })

  const deleted = await app.inject({
    method: 'DELETE',
    url: `/api/dramas/w-scene/stage-library/entries/${entry.id}`,
  })
  expect(deleted.statusCode).toBe(409)
  expect(deleted.json().error.code).toBe('ASSET_IN_USE')
  await expect(
    app.db.delete(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.id, entry.id)),
  ).rejects.toThrow()

  await expect(app.db.insert(dependencies).values({
    dramaId: 'w-scene',
    sceneId: scene.id,
    entryId: 'entry-does-not-exist',
    operationId: 'test-missing-operation',
    createdAt: Date.now(),
  })).rejects.toThrow()
})

test('entry metadata and authoritative blob refs commit in one row before cache reads', async () => {
  const blobId = await upload('w1', Buffer.from('authoritative-entry-ref'))
  const entry = libraryEntry('entry-authoritative-ref', { blobId })
  const blobRefs: StageBlobRef[] = [{ blobId, role: 'model' }]
  expect((await putEntry('w1', entry, blobRefs)).statusCode).toBe(204)

  const row = (
    await app.db.select().from(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.id, entry.id))
  )[0]
  expect(row).toMatchObject({ entryJson: entry, blobRefsJson: blobRefs })
  await app.db.delete(scene3dBlobRefs).where(and(
    eq(scene3dBlobRefs.ownerType, 'library_entry'),
    eq(scene3dBlobRefs.ownerId, entry.id),
  ))

  const read = await app.inject({
    method: 'GET',
    url: `/api/dramas/w1/stage-library/blobs/${blobId}`,
  })
  expect(read.statusCode).toBe(200)
})

test('scene State authorizes textures without a rebuilt reference cache', async () => {
  const blobId = await upload('w-scene', Buffer.from('authoritative-scene-ref'))
  const scene = await createScene('w-scene', 'Authoritative scene refs')
  const saved = await app.inject({
    method: 'PUT',
    url: `/api/dramas/w-scene/scenes3d/${scene.id}`,
    payload: { name: scene.name, state: { texture: blobId }, expectedRevision: 1 },
  })
  expect(saved.statusCode).toBe(200)
  const row = (
    await app.db.select().from(scene3dScenes).where(eq(scene3dScenes.id, scene.id))
  )[0]
  expect(row).toMatchObject({
    stateJson: { texture: blobId },
    blobRefsJson: [{ blobId, role: 'texture' }],
  })
  await app.db.delete(scene3dBlobRefs).where(and(
    eq(scene3dBlobRefs.ownerType, 'scene'),
    eq(scene3dBlobRefs.ownerId, scene.id),
  ))

  const read = await app.inject({
    method: 'GET',
    url: `/api/dramas/w-scene/stage-library/blobs/${blobId}`,
  })
  expect(read.statusCode).toBe(200)
})

test('orphan enumeration preserves pending operations and refs while allowing real orphan deletion', async () => {
  const pendingBlobId = await upload('w1', Buffer.from('pending-orphan-enumeration'))
  const orphanBlobId = await upload('w1', Buffer.from('actual-orphan-enumeration'))
  const now = Date.now()
  await app.db.insert(scene3dWriteOperations).values({
    id: 'pending-orphan-enumeration-operation',
    dramaId: 'w1',
    ownerType: 'library_entry',
    ownerId: 'pending-orphan-enumeration-entry',
    state: 'pending',
    createdAt: now,
  })
  await app.db.insert(scene3dBlobRefs).values({
    dramaId: 'w1',
    ownerType: 'library_entry',
    ownerId: 'pending-orphan-enumeration-entry',
    blobId: pendingBlobId,
    role: 'model',
    operationId: 'pending-orphan-enumeration-operation',
    cacheState: 'pending',
    createdAt: now,
  })

  const enumerated = await app.inject({
    method: 'GET',
    url: '/api/dramas/w1/stage-library/blobs',
  })
  expect(enumerated.statusCode).toBe(200)
  expect(enumerated.json().blobIds).toContain(orphanBlobId)
  expect(enumerated.json().blobIds).not.toContain(pendingBlobId)
  expect(await app.db.select().from(scene3dWriteOperations).where(
    eq(scene3dWriteOperations.id, 'pending-orphan-enumeration-operation'),
  )).toHaveLength(1)
  expect(await app.db.select().from(scene3dBlobRefs).where(
    eq(scene3dBlobRefs.operationId, 'pending-orphan-enumeration-operation'),
  )).toHaveLength(1)

  expect((await app.inject({
    method: 'DELETE',
    url: `/api/dramas/w1/stage-library/blobs/${orphanBlobId}`,
  })).statusCode).toBe(204)
  expect(await app.db.select().from(scene3dBlobs).where(
    eq(scene3dBlobs.id, pendingBlobId),
  )).toHaveLength(1)
  expect(await app.db.select().from(scene3dWriteOperations).where(
    eq(scene3dWriteOperations.id, 'pending-orphan-enumeration-operation'),
  )).toHaveLength(1)
  expect(await app.db.select().from(scene3dBlobRefs).where(
    eq(scene3dBlobRefs.operationId, 'pending-orphan-enumeration-operation'),
  )).toHaveLength(1)
})

test('explicit recovery rebuilds missing and stale caches without false deletion guards', async () => {
  const module = await import('../src/stage/blobs.js')
  const reconcile = (module as Record<string, any>).reconcileStageReferenceCaches
  expect(reconcile).toBeTypeOf('function')
  if (!reconcile) return

  const staleBlobId = await upload('w1', Buffer.from('stale-entry-cache'))
  const staleEntry = libraryEntry('entry-stale-cache', { blobId: staleBlobId })
  expect((await putEntry('w1', staleEntry, [{ blobId: staleBlobId, role: 'model' }])).statusCode).toBe(204)
  await app.db.update(scene3dLibraryEntries).set({
    entryJson: { ...staleEntry, blobId: null },
    blobRefsJson: [],
  }).where(eq(scene3dLibraryEntries.id, staleEntry.id))
  await reconcile(app.db)
  expect((await app.inject({
    method: 'DELETE',
    url: `/api/dramas/w1/stage-library/blobs/${staleBlobId}`,
  })).statusCode).toBe(204)

  const entry = libraryEntry('entry-recovered-scene-dependency')
  expect((await putEntry('w-scene', entry)).statusCode).toBe(204)
  const scene = await createScene('w-scene', 'Recovered dependency')
  await app.db.update(scene3dScenes).set({
    stateJson: { placement: entry.id },
    libraryEntryIdsJson: [entry.id],
  }).where(eq(scene3dScenes.id, scene.id))
  await reconcile(app.db)
  expect((await app.inject({
    method: 'DELETE',
    url: `/api/dramas/w-scene/stage-library/entries/${entry.id}`,
  })).statusCode).toBe(409)

  await app.db.update(scene3dScenes).set({
    stateJson: null,
    libraryEntryIdsJson: [],
  }).where(eq(scene3dScenes.id, scene.id))
  await reconcile(app.db)
  expect((await app.inject({
    method: 'DELETE',
    url: `/api/dramas/w-scene/stage-library/entries/${entry.id}`,
  })).statusCode).toBe(204)
})
