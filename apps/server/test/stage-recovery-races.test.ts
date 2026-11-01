import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, expect, test } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { FastifyInstance } from 'fastify'
import type { StageBlobRef, StageLibraryEntry } from '@dreamloom/script-core'
import { buildServer } from '../src/server.js'
import { createDb } from '../src/db/index.js'
import {
  scene3dBlobGrants,
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
} from '../src/db/schema.js'
import { reconcileStageReferenceCaches } from '../src/stage/blobs.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const legacyScenes = sqliteTable('scene3d_scenes', {
  id: text('id'),
  workspaceId: text('workspaceId'),
  userId: text('userId'),
  name: text('name'),
  scope: text('scope'),
  stateJson: text('stateJson', { mode: 'json' }),
  stateVersion: integer('stateVersion'),
  libraryEntryIdsJson: text('libraryEntryIdsJson', { mode: 'json' }).$type<string[]>(),
  revision: integer('revision'),
  createdAt: integer('createdAt'),
  updatedAt: integer('updatedAt'),
})
const legacyBlobRefs = sqliteTable('scene3d_blob_refs', {
  workspaceId: text('workspaceId'),
  userId: text('userId'),
  ownerType: text('ownerType'),
  ownerId: text('ownerId'),
  blobId: text('blobId'),
  role: text('role'),
  operationId: text('operationId'),
  createdAt: integer('createdAt'),
})
/** 0016 之前这两张表仍是 workspaceId 列，按迁移当时真实列名写入，0028 再统一改名。 */
const legacyBlobs = sqliteTable('scene3d_blobs', {
  id: text('id'),
  workspaceId: text('workspaceId'),
  sha256: text('sha256'),
  mimeType: text('mimeType'),
  sizeBytes: integer('sizeBytes'),
  storageKey: text('storageKey'),
  createdAt: integer('createdAt'),
})
const legacyBlobGrants = sqliteTable('scene3d_blob_grants', {
  workspaceId: text('workspaceId'),
  blobId: text('blobId'),
  createdAt: integer('createdAt'),
})

const tempPaths: string[] = []
const apps: FastifyInstance[] = []

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
  for (const path of tempPaths.splice(0)) rmSync(path, { recursive: true, force: true })
})

function multipartPayload(data: Buffer) {
  const boundary = '----dreamloom-stage-recovery-test-boundary'
  return {
    body: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\n` +
          'Content-Disposition: form-data; name="file"; filename="stage.bin"\r\n' +
          'Content-Type: application/octet-stream\r\n\r\n',
      ),
      data,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  }
}

async function upload(app: FastifyInstance, bytes: Buffer) {
  const { body, contentType } = multipartPayload(bytes)
  const response = await app.inject({
    method: 'POST',
    url: '/api/dramas/w1/stage-library/blobs',
    headers: { 'content-type': contentType },
    payload: body,
  })
  expect(response.statusCode).toBe(200)
  return response.json().blobId as string
}

async function putEntry(app: FastifyInstance, blobId: string) {
  const entry: StageLibraryEntry = {
    id: 'entry-stale-reconcile',
    kind: 'model',
    name: 'Stale reconciliation',
    blobId,
  }
  const blobRefs: StageBlobRef[] = [{ blobId, role: 'model' }]
  const response = await app.inject({
    method: 'PUT',
    url: '/api/dramas/w1/stage-library/entries/entry-stale-reconcile',
    payload: { entry, blobRefs },
  })
  expect(response.statusCode).toBe(204)
}

test('torn authority/cache reads cannot delete a newer writer or reap its live blob', async () => {
  const module = await import('../src/stage/blobs.js')
  const createSnapshot = (module as Record<string, any>).createStageReferenceCacheSnapshot
  expect(createSnapshot).toBeTypeOf('function')
  if (!createSnapshot) return

  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-stage-torn-snapshot-'))
  tempPaths.push(dir)
  const app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(dir) })
  apps.push(app)
  await registerTestDramas(app, ['w1'])
  const first = await upload(app, Buffer.from('first-generation'))
  const second = await upload(app, Buffer.from('second-generation'))
  await putEntry(app, first)

  const tornSnapshot = await createSnapshot(app.db)
  await putEntry(app, second)
  tornSnapshot.existingRefs = await app.db.select().from(scene3dBlobRefs).where(
    eq(scene3dBlobRefs.cacheState, 'committed'),
  )
  tornSnapshot.existingDependencies = []
  await reconcileStageReferenceCaches(app.db, true, tornSnapshot)

  const cached = await app.db.select().from(scene3dBlobRefs).where(and(
    eq(scene3dBlobRefs.ownerType, 'library_entry'),
    eq(scene3dBlobRefs.ownerId, 'entry-stale-reconcile'),
    eq(scene3dBlobRefs.blobId, second),
  ))
  expect(cached).toHaveLength(1)

  const deleted = await app.inject({
    method: 'DELETE',
    url: `/api/dramas/w1/stage-library/blobs/${second}`,
  })
  expect(deleted.statusCode).toBe(409)
  expect(deleted.json().error.code).toBe('ASSET_IN_USE')
  const read = await app.inject({
    method: 'GET',
    url: `/api/dramas/w1/stage-library/blobs/${second}`,
  })
  expect(read.statusCode).toBe(200)
  expect(read.body).toBe('second-generation')
})

test('stale generation apply cannot resurrect refs or block valid blob and entry deletion', async () => {
  const module = await import('../src/stage/blobs.js')
  const createSnapshot = (module as Record<string, any>).createStageReferenceCacheSnapshot
  expect(createSnapshot).toBeTypeOf('function')
  if (!createSnapshot) return

  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-stage-stale-generation-'))
  tempPaths.push(dir)
  const app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(dir) })
  apps.push(app)
  await registerTestDramas(app, ['w1'])
  const first = await upload(app, Buffer.from('stale-generation-blob'))
  const second = await upload(app, Buffer.from('current-generation-blob'))
  await putEntry(app, first)
  const created = await app.inject({
    method: 'POST',
    url: '/api/dramas/w1/scenes3d',
    payload: { name: 'Generation race' },
  })
  expect(created.statusCode).toBe(201)
  const sceneId = created.json().scene.id as string
  const sceneA = await app.inject({
    method: 'PUT',
    url: `/api/dramas/w1/scenes3d/${sceneId}`,
    payload: {
      name: 'Generation race',
      state: { entry: 'entry-stale-reconcile', texture: first },
      expectedRevision: 1,
    },
  })
  expect(sceneA.statusCode).toBe(200)
  const snapshotA = await createSnapshot(app.db)

  const sceneB = await app.inject({
    method: 'PUT',
    url: `/api/dramas/w1/scenes3d/${sceneId}`,
    payload: { name: 'Generation race', state: {}, expectedRevision: 2 },
  })
  expect(sceneB.statusCode).toBe(200)
  await putEntry(app, second)
  expect(await upload(app, Buffer.from('stale-generation-blob'))).toBe(first)

  await reconcileStageReferenceCaches(app.db, true, snapshotA)

  const staleRefs = await app.db.select().from(scene3dBlobRefs).where(
    eq(scene3dBlobRefs.blobId, first),
  )
  const staleDependencies = await app.db.select().from(scene3dSceneLibraryEntries).where(and(
    eq(scene3dSceneLibraryEntries.sceneId, sceneId),
    eq(scene3dSceneLibraryEntries.entryId, 'entry-stale-reconcile'),
  ))
  expect(staleRefs).toEqual([])
  expect(staleDependencies).toEqual([])

  const deletedBlob = await app.inject({
    method: 'DELETE',
    url: `/api/dramas/w1/stage-library/blobs/${first}`,
  })
  expect(deletedBlob.statusCode).toBe(204)
  const deletedEntry = await app.inject({
    method: 'DELETE',
    url: '/api/dramas/w1/stage-library/entries/entry-stale-reconcile',
  })
  expect(deletedEntry.statusCode).toBe(204)
})

test('a writer removes only its explicitly superseded reference operation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-stage-operation-cleanup-'))
  tempPaths.push(dir)
  const app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(dir) })
  apps.push(app)
  await registerTestDramas(app, ['w1'])
  const first = await upload(app, Buffer.from('superseded-operation'))
  const second = await upload(app, Buffer.from('current-operation'))
  await putEntry(app, first)
  const firstOperation = (
    await app.db.select().from(scene3dLibraryEntries).where(
      eq(scene3dLibraryEntries.id, 'entry-stale-reconcile'),
    )
  )[0]?.referenceOperationId

  await putEntry(app, second)
  const current = (
    await app.db.select().from(scene3dLibraryEntries).where(
      eq(scene3dLibraryEntries.id, 'entry-stale-reconcile'),
    )
  )[0]
  const cached = await app.db.select().from(scene3dBlobRefs).where(and(
    eq(scene3dBlobRefs.ownerType, 'library_entry'),
    eq(scene3dBlobRefs.ownerId, 'entry-stale-reconcile'),
  ))
  expect(firstOperation).not.toBe(current?.referenceOperationId)
  expect(cached).toHaveLength(1)
  expect(cached[0]).toMatchObject({
    blobId: second,
    operationId: current?.referenceOperationId,
    cacheState: 'committed',
  })
  expect(cached.some((row) => row.operationId === firstOperation)).toBe(false)
})

test('startup recovery removes stale and pending rows and rebuilds current authority', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-stage-startup-recovery-'))
  tempPaths.push(dir)
  const app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(dir) })
  apps.push(app)
  await registerTestDramas(app, ['w1'])
  const current = await upload(app, Buffer.from('startup-current'))
  const stale = await upload(app, Buffer.from('startup-stale'))
  const pending = await upload(app, Buffer.from('startup-pending'))
  await putEntry(app, current)
  const now = Date.now()
  await app.db.insert(scene3dWriteOperations).values([
    {
      id: 'stale-operation',
      dramaId: 'w1',
      ownerType: 'library_entry',
      ownerId: 'entry-stale-reconcile',
      state: 'committed',
      createdAt: now,
    },
    {
      id: 'interrupted-operation',
      dramaId: 'w1',
      ownerType: 'library_entry',
      ownerId: 'entry-stale-reconcile',
      createdAt: now,
    },
  ])
  await app.db.insert(scene3dBlobRefs).values([
    {
      dramaId: 'w1',
      ownerType: 'library_entry',
      ownerId: 'entry-stale-reconcile',
      blobId: stale,
      role: 'model',
      operationId: 'stale-operation',
      cacheState: 'committed',
      createdAt: now,
    },
    {
      dramaId: 'w1',
      ownerType: 'library_entry',
      ownerId: 'entry-stale-reconcile',
      blobId: pending,
      role: 'model',
      operationId: 'interrupted-operation',
      cacheState: 'pending',
      createdAt: now,
    },
  ])

  await reconcileStageReferenceCaches(app.db)

  const cached = await app.db.select().from(scene3dBlobRefs).where(and(
    eq(scene3dBlobRefs.ownerType, 'library_entry'),
    eq(scene3dBlobRefs.ownerId, 'entry-stale-reconcile'),
  ))
  expect(cached).toHaveLength(1)
  expect(cached[0]).toMatchObject({ blobId: current, cacheState: 'committed' })
})

test('0016 does not promote stale cache and source recovery restores only committed State refs', async () => {
  const migrationsDir = fileURLToPath(new URL('../drizzle', import.meta.url))
  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-stage-migration-'))
  tempPaths.push(dir)
  const legacyMigrations = join(dir, 'legacy-migrations')
  cpSync(migrationsDir, legacyMigrations, { recursive: true })
  for (const file of readdirSync(legacyMigrations)) {
    if (/^00(?:1[6-9]|[2-9][0-9])/.test(file)) rmSync(join(legacyMigrations, file), { force: true })
  }
  const metaDir = join(legacyMigrations, 'meta')
  for (const file of readdirSync(metaDir)) {
    if (/^00(?:1[6-9]|[2-9][0-9])/.test(file)) rmSync(join(metaDir, file), { force: true })
  }
  const journalPath = join(metaDir, '_journal.json')
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'))
  journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 15)
  writeFileSync(journalPath, JSON.stringify(journal))

  const dbPath = join(dir, 'upgrade.db')
  const legacy = createDb(dbPath, legacyMigrations)
  const now = Date.now()
  for (const [id, workspaceId] of [['committed-blob', 'w1'], ['stale-blob', 'w2']] as const) {
    await legacy.insert(legacyBlobs).values({
      id,
      workspaceId,
      sha256: id,
      mimeType: 'application/octet-stream',
      sizeBytes: 1,
      storageKey: `stage/${id}`,
      createdAt: now,
    })
  }
  await legacy.insert(legacyBlobGrants).values({
    workspaceId: 'w1',
    blobId: 'committed-blob',
    createdAt: now,
  })
  await legacy.insert(legacyScenes).values({
    id: 'scene-upgrade',
    workspaceId: 'w1',
    userId: 'user_local',
    name: 'Upgrade scene',
    scope: 'drama',
    stateJson: { texture: 'committed-blob', stale: 'stale-blob' },
    stateVersion: 1,
    libraryEntryIdsJson: [],
    revision: 1,
    createdAt: now,
    updatedAt: now,
  })
  await legacy.insert(legacyBlobRefs).values({
    workspaceId: 'w1',
    userId: 'user_local',
    ownerType: 'scene',
    ownerId: 'scene-upgrade',
    blobId: 'stale-blob',
    role: 'texture',
    operationId: 'pending-obsolete',
    createdAt: now,
  })
  ;(legacy as any).$client.close()

  const migrated = createDb(dbPath, migrationsDir)
  const migratedScene = (
    await migrated.select().from(scene3dScenes).where(eq(scene3dScenes.id, 'scene-upgrade'))
  )[0]
  expect(migratedScene?.blobRefsJson).toEqual([])
  ;(migrated as any).$client.close()

  const recovered = createDb(dbPath, migrationsDir)
  await reconcileStageReferenceCaches(recovered)
  const recoveredScene = (
    await recovered.select().from(scene3dScenes).where(eq(scene3dScenes.id, 'scene-upgrade'))
  )[0]
  expect(recoveredScene?.blobRefsJson).toEqual([{ blobId: 'committed-blob', role: 'texture' }])
  const cached = await recovered.select().from(scene3dBlobRefs).where(and(
    eq(scene3dBlobRefs.ownerType, 'scene'),
    eq(scene3dBlobRefs.ownerId, 'scene-upgrade'),
  ))
  expect(cached.map((row) => row.blobId)).toEqual(['committed-blob'])
  ;(recovered as any).$client.close()
})
