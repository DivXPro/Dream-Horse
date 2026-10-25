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
  scene3dScenes,
} from '../src/db/schema.js'
import { reconcileStageReferenceCaches } from '../src/stage/blobs.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestWorkspaces } from './fixtures/register-workspaces.js'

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
    url: '/api/workspaces/w1/stage-library/blobs',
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
    url: '/api/workspaces/w1/stage-library/entries/entry-stale-reconcile',
    payload: { entry, blobRefs },
  })
  expect(response.statusCode).toBe(204)
}

test('stale reconciliation cannot delete a newer committed generation', async () => {
  const module = await import('../src/stage/blobs.js')
  const createSnapshot = (module as Record<string, any>).createStageReferenceCacheSnapshot
  expect(createSnapshot).toBeTypeOf('function')
  if (!createSnapshot) return

  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-stage-stale-snapshot-'))
  tempPaths.push(dir)
  const app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(dir) })
  apps.push(app)
  await registerTestWorkspaces(app, ['w1'])
  const first = await upload(app, Buffer.from('first-generation'))
  const second = await upload(app, Buffer.from('second-generation'))
  await putEntry(app, first)

  const staleSnapshot = await createSnapshot(app.db)
  await putEntry(app, second)
  await reconcileStageReferenceCaches(app.db, true, staleSnapshot)

  const cached = await app.db.select().from(scene3dBlobRefs).where(and(
    eq(scene3dBlobRefs.ownerType, 'library_entry'),
    eq(scene3dBlobRefs.ownerId, 'entry-stale-reconcile'),
  ))
  expect(cached.some((row) => row.blobId === second)).toBe(true)

  const deleted = await app.inject({
    method: 'DELETE',
    url: `/api/workspaces/w1/stage-library/blobs/${second}`,
  })
  expect(deleted.statusCode).toBe(409)
  expect(deleted.json().error.code).toBe('ASSET_IN_USE')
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
    await legacy.insert(scene3dBlobs).values({
      id,
      workspaceId,
      sha256: id,
      mimeType: 'application/octet-stream',
      sizeBytes: 1,
      storageKey: `stage/${id}`,
      createdAt: now,
    })
  }
  await legacy.insert(scene3dBlobGrants).values({
    workspaceId: 'w1',
    blobId: 'committed-blob',
    createdAt: now,
  })
  await legacy.insert(legacyScenes).values({
    id: 'scene-upgrade',
    workspaceId: 'w1',
    userId: 'user_local',
    name: 'Upgrade scene',
    scope: 'workspace',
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
