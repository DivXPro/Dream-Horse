import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import * as schema from '../src/db/schema.js'
import { buildServer } from '../src/server.js'
import {
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
} from '../src/db/schema.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestWorkspaces } from './fixtures/register-workspaces.js'

const apps: FastifyInstance[] = []
const tempPaths: string[] = []

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
  for (const path of tempPaths.splice(0)) rmSync(path, { recursive: true, force: true })
})

function cloneGroups() {
  return (schema as Record<string, any>).scene3dCloneGroups
}

async function createApp(dbPath: string, assetsDir: string) {
  const app = await buildServer({
    dbPath,
    assetStorage: createLocalObjectStorage(assetsDir),
  })
  apps.push(app)
  return app
}

async function upload(app: FastifyInstance, bytes: Buffer) {
  const boundary = '----dreamloom-stage-clone-recovery-boundary'
  const response = await app.inject({
    method: 'POST',
    url: '/api/workspaces/w1/stage-library/blobs',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\n` +
          'Content-Disposition: form-data; name="file"; filename="stage.bin"\r\n' +
          'Content-Type: application/octet-stream\r\n\r\n',
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  })
  expect(response.statusCode).toBe(200)
  return response.json().blobId as string
}

async function seedPendingClone(
  app: FastifyInstance,
  { includeScene, suffix }: { includeScene: boolean; suffix: string },
) {
  const groups = cloneGroups()
  const now = Date.now()
  const groupId = `pending-group-${suffix}`
  const entryId = `pending-entry-${suffix}`
  const sceneId = `pending-scene-${suffix}`
  const entryOperationId = `pending-entry-operation-${suffix}`
  const sceneOperationId = `pending-scene-operation-${suffix}`
  const orphanOperationId = `pending-orphan-operation-${suffix}`
  const orphanOwnerId = `pending-orphan-owner-${suffix}`
  const blobId = await upload(app, Buffer.from(`pending-clone-${suffix}`))
  await app.db.insert(groups).values({
    id: groupId,
    workspaceId: 'global',
    state: 'pending',
    createdAt: now,
  })
  await app.db.insert(scene3dWriteOperations).values({
    id: entryOperationId,
    workspaceId: 'global',
    ownerType: 'library_entry',
    ownerId: entryId,
    state: 'committed',
    createdAt: now,
  })
  await app.db.insert(scene3dLibraryEntries).values({
    id: entryId,
    workspaceId: 'global',
    kind: 'model',
    name: 'Pending clone',
    scope: 'global',
    sourceEntryId: 'source-entry',
    entryJson: { id: entryId, kind: 'model', name: 'Pending clone', blobId },
    blobRefsJson: [{ blobId, role: 'model' }],
    referenceOperationId: entryOperationId,
    cloneGroupId: groupId,
    createdAt: now,
    updatedAt: now,
  } as any)
  await app.db.insert(scene3dBlobRefs).values({
    workspaceId: 'global',
    ownerType: 'library_entry',
    ownerId: entryId,
    blobId,
    role: 'model',
    operationId: entryOperationId,
    cacheState: 'committed',
    createdAt: now,
  })
  if (includeScene) {
    await app.db.insert(scene3dWriteOperations).values({
      id: sceneOperationId,
      workspaceId: 'global',
      ownerType: 'scene',
      ownerId: sceneId,
      state: 'committed',
      createdAt: now,
    })
    await app.db.insert(scene3dScenes).values({
      id: sceneId,
      workspaceId: 'global',
      name: 'Pending scene',
      scope: 'global',
      sourceSceneId: 'source-scene',
      stateJson: { placement: entryId, texture: blobId },
      libraryEntryIdsJson: [entryId],
      blobRefsJson: [{ blobId, role: 'texture' }],
      referenceOperationId: sceneOperationId,
      cloneGroupId: groupId,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    } as any)
    await app.db.insert(scene3dBlobRefs).values({
      workspaceId: 'global',
      ownerType: 'scene',
      ownerId: sceneId,
      blobId,
      role: 'texture',
      operationId: sceneOperationId,
      cacheState: 'committed',
      createdAt: now,
    })
    await app.db.insert(scene3dSceneLibraryEntries).values({
      workspaceId: 'global',
      sceneId,
      entryId,
      operationId: sceneOperationId,
      cacheState: 'committed',
      createdAt: now,
    })
  }
  await app.db.insert(scene3dWriteOperations).values({
    id: orphanOperationId,
    workspaceId: 'global',
    ownerType: 'library_entry',
    ownerId: orphanOwnerId,
    cloneGroupId: groupId,
    createdAt: now,
  } as any)
  await app.db.insert(scene3dBlobRefs).values({
    workspaceId: 'global',
    ownerType: 'library_entry',
    ownerId: orphanOwnerId,
    blobId,
    role: 'model',
    operationId: orphanOperationId,
    createdAt: now,
  })
  return {
    groupId,
    entryId,
    sceneId,
    entryOperationId,
    sceneOperationId,
    orphanOperationId,
    orphanOwnerId,
    blobId,
  }
}

async function restart(app: FastifyInstance, dbPath: string, assetsDir: string) {
  await app.close()
  apps.splice(apps.indexOf(app), 1)
  return createApp(dbPath, assetsDir)
}

async function expectCloneRowsRemoved(app: FastifyInstance, ids: {
  groupId: string
  entryId: string
  sceneId: string
  entryOperationId: string
  sceneOperationId: string
  orphanOperationId: string
  orphanOwnerId: string
  blobId: string
}) {
  expect(await app.db.select().from(cloneGroups()).where(eq(cloneGroups().id, ids.groupId))).toHaveLength(0)
  expect(await app.db.select().from(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.id, ids.entryId))).toHaveLength(0)
  expect(await app.db.select().from(scene3dScenes).where(eq(scene3dScenes.id, ids.sceneId))).toHaveLength(0)
  expect(await app.db.select().from(scene3dBlobRefs).where(eq(scene3dBlobRefs.ownerId, ids.entryId))).toHaveLength(0)
  expect(await app.db.select().from(scene3dBlobRefs).where(eq(scene3dBlobRefs.ownerId, ids.sceneId))).toHaveLength(0)
  expect(await app.db.select().from(scene3dBlobRefs).where(eq(scene3dBlobRefs.ownerId, ids.orphanOwnerId))).toHaveLength(0)
  expect(await app.db.select().from(scene3dSceneLibraryEntries).where(eq(scene3dSceneLibraryEntries.sceneId, ids.sceneId))).toHaveLength(0)
  expect(await app.db.select().from(scene3dWriteOperations).where(eq(scene3dWriteOperations.id, ids.entryOperationId))).toHaveLength(0)
  expect(await app.db.select().from(scene3dWriteOperations).where(eq(scene3dWriteOperations.id, ids.sceneOperationId))).toHaveLength(0)
  expect(await app.db.select().from(scene3dWriteOperations).where(eq(scene3dWriteOperations.id, ids.orphanOperationId))).toHaveLength(0)
  expect(await app.db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, ids.blobId))).toHaveLength(1)
}

test('pending scene clone groups are invisible and startup recovery removes every clone artifact', async () => {
  expect(cloneGroups()).toBeDefined()
  expect(scene3dWriteOperations.cloneGroupId).toBeDefined()
  if (!cloneGroups() || !scene3dWriteOperations.cloneGroupId) return
  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-stage-clone-scene-recovery-'))
  const assetsDir = join(dir, 'assets')
  tempPaths.push(dir)
  const dbPath = join(dir, 'app.db')
  let app = await createApp(dbPath, assetsDir)
  await registerTestWorkspaces(app, ['w1', 'w2'])
  const ids = await seedPendingClone(app, { includeScene: true, suffix: 'scene' })

  const listed = await app.inject({
    method: 'GET',
    url: '/api/workspaces/w2/stage-library/entries',
  })
  expect(listed.statusCode).toBe(200)
  expect(listed.json().entries.map((entry: { id: string }) => entry.id)).not.toContain(ids.entryId)
  expect((await app.inject({
    method: 'GET',
    url: `/api/workspaces/w2/stage-library/entries/${ids.entryId}`,
  })).statusCode).toBe(404)
  expect((await app.inject({ method: 'GET', url: `/api/scenes3d/${ids.sceneId}` })).statusCode).toBe(404)
  expect((await app.inject({
    method: 'GET',
    url: `/api/workspaces/w2/stage-library/blobs/${ids.blobId}`,
  })).statusCode).toBe(404)
  expect((await app.inject({
    method: 'POST',
    url: '/api/workspaces/w2/scenes3d/import',
    payload: { sourceSceneId: ids.sceneId },
  })).statusCode).toBe(404)

  app = await restart(app, dbPath, assetsDir)
  await expectCloneRowsRemoved(app, ids)
})

test('startup recovery removes a pending single-entry clone and its operation and refs', async () => {
  expect(cloneGroups()).toBeDefined()
  expect(scene3dWriteOperations.cloneGroupId).toBeDefined()
  if (!cloneGroups() || !scene3dWriteOperations.cloneGroupId) return
  const dir = mkdtempSync(join(tmpdir(), 'dreamloom-stage-clone-entry-recovery-'))
  const assetsDir = join(dir, 'assets')
  tempPaths.push(dir)
  const dbPath = join(dir, 'app.db')
  let app = await createApp(dbPath, assetsDir)
  await registerTestWorkspaces(app, ['w1', 'w2'])
  const ids = await seedPendingClone(app, { includeScene: false, suffix: 'entry' })

  expect((await app.inject({
    method: 'GET',
    url: `/api/workspaces/w2/stage-library/entries/${ids.entryId}`,
  })).statusCode).toBe(404)
  expect((await app.inject({
    method: 'GET',
    url: `/api/workspaces/w2/stage-library/blobs/${ids.blobId}`,
  })).statusCode).toBe(404)

  app = await restart(app, dbPath, assetsDir)
  await expectCloneRowsRemoved(app, ids)
})
