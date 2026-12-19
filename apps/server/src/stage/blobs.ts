import { createHash } from 'node:crypto'
import { and, eq, notExists } from 'drizzle-orm'
import type { SQLWrapper } from 'drizzle-orm'
import { collectStageLibraryReferences, createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import {
  scene3dAuthorities,
  scene3dAuthorityArchives as archives,
  scene3dBlobGrants,
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dCloneGroups,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
} from '../db/schema.js'
import { LOCAL_USER_ID } from '../identity.js'
import type { ObjectStorage } from '../storage/types.js'

export type StageDb = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>

export function stageCloneVisible(db: StageDb, cloneGroupId: SQLWrapper) {
  return notExists(db.select().from(scene3dCloneGroups).where(and(
    eq(scene3dCloneGroups.id, cloneGroupId),
    eq(scene3dCloneGroups.state, 'pending'),
  )))
}

export async function storeStageBlob(
  { db, storage }: { db: StageDb; storage: ObjectStorage },
  { dramaId, buffer, mimeType, userId = LOCAL_USER_ID }: { dramaId: string; buffer: Buffer; mimeType: string; userId?: string },
) {
  const blobId = createHash('sha256').update(buffer).digest('hex')
  const storageKey = `stage/${blobId}`
  await db.insert(scene3dBlobs).values({
    id: blobId,
    dramaId,
    userId,
    sha256: blobId,
    mimeType,
    sizeBytes: buffer.byteLength,
    storageKey,
    createdAt: Date.now(),
  }).onConflictDoNothing()
  await db.insert(scene3dBlobGrants).values({
    dramaId,
    userId,
    blobId,
    createdAt: Date.now(),
  }).onConflictDoNothing()
  await storage.put(storageKey, buffer, mimeType)
  return { blobId }
}

export async function listVisibleStageBlobIds(
  db: StageDb,
  dramaId: string,
  includeDramaUploads = false,
) {
  const visible = new Set<string>()
  if (includeDramaUploads) {
    const grants = await db
      .select({ blobId: scene3dBlobGrants.blobId })
      .from(scene3dBlobGrants)
      .where(eq(scene3dBlobGrants.dramaId, dramaId))
    grants.forEach((grant) => visible.add(grant.blobId))
  }

  const [entries, scenes] = await Promise.all([
    db.select({
      dramaId: scene3dLibraryEntries.dramaId,
      scope: scene3dLibraryEntries.scope,
      blobRefs: scene3dLibraryEntries.blobRefsJson,
    }).from(scene3dLibraryEntries).where(
      stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
    ),
    db.select({
      dramaId: scene3dScenes.dramaId,
      scope: scene3dScenes.scope,
      blobRefs: scene3dScenes.blobRefsJson,
    }).from(scene3dScenes).where(stageCloneVisible(db, scene3dScenes.cloneGroupId)),
  ])
  for (const entry of entries) {
    if (entry.dramaId !== dramaId && entry.scope !== 'global') continue
    entry.blobRefs.forEach((ref) => visible.add(ref.blobId))
  }
  for (const scene of scenes) {
    if (scene.dramaId !== dramaId && scene.scope !== 'global') continue
    scene.blobRefs.forEach((ref) => visible.add(ref.blobId))
  }
  return visible
}

function buildCommittedCacheRows(
  entries: Array<typeof scene3dLibraryEntries.$inferSelect>,
  scenes: Array<Pick<typeof scene3dScenes.$inferSelect,
    'id' | 'userId' | 'dramaId' | 'blobRefsJson' | 'libraryEntryIdsJson' | 'referenceOperationId'>>,
  blobIds: ReadonlySet<string>,
) {
  const entryIds = new Set(entries.map((entry) => entry.id))
  const now = Date.now()
  const blobRefs = new Map<string, (typeof scene3dBlobRefs.$inferInsert & { operationId: string })>()
  const dependencies = new Map<string, (typeof scene3dSceneLibraryEntries.$inferInsert & { operationId: string })>()
  for (const entry of entries) {
    for (const ref of entry.blobRefsJson) {
      if (!blobIds.has(ref.blobId)) continue
      blobRefs.set(`${entry.id}:${ref.blobId}:${ref.role}:${entry.referenceOperationId}`, {
        dramaId: entry.dramaId,
        userId: entry.userId,
        ownerType: 'library_entry',
        ownerId: entry.id,
        blobId: ref.blobId,
        role: ref.role,
        operationId: entry.referenceOperationId,
        cacheState: 'committed',
        createdAt: now,
      })
    }
  }
  for (const scene of scenes) {
    for (const ref of scene.blobRefsJson) {
      if (!blobIds.has(ref.blobId)) continue
      blobRefs.set(`${scene.id}:${ref.blobId}:${ref.role}:${scene.referenceOperationId}`, {
        dramaId: scene.dramaId,
        userId: scene.userId,
        ownerType: 'scene',
        ownerId: scene.id,
        blobId: ref.blobId,
        role: ref.role,
        operationId: scene.referenceOperationId,
        cacheState: 'committed',
        createdAt: now,
      })
    }
    for (const entryId of new Set(scene.libraryEntryIdsJson)) {
      if (!entryIds.has(entryId)) continue
      dependencies.set(`${scene.id}:${entryId}:${scene.referenceOperationId}`, {
        dramaId: scene.dramaId,
        userId: scene.userId,
        sceneId: scene.id,
        entryId,
        operationId: scene.referenceOperationId,
        cacheState: 'committed',
        createdAt: now,
      })
    }
  }
  return { blobRefs: [...blobRefs.values()], dependencies: [...dependencies.values()] }
}

export async function createStageReferenceCacheSnapshot(db: StageDb) {
  const [entries, scenes, blobs, archived] = await Promise.all([
    db.select().from(scene3dLibraryEntries).where(
      stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
    ),
    db.select().from(scene3dScenes).where(stageCloneVisible(db, scene3dScenes.cloneGroupId)),
    db.select({ id: scene3dBlobs.id }).from(scene3dBlobs),
    db.select({
      id: archives.sceneId, userId: archives.userId, dramaId: archives.dramaId,
      blobRefsJson: archives.blobRefsJson, libraryEntryIdsJson: archives.libraryEntryIdsJson,
      referenceOperationId: archives.referenceOperationId,
    }).from(archives),
  ])
  return buildCommittedCacheRows(entries, [...scenes, ...archived], new Set(blobs.map((blob) => blob.id)))
}

type StageReferenceCacheSnapshot = Awaited<ReturnType<typeof createStageReferenceCacheSnapshot>>

async function hasStageWriteOperation(db: StageDb, operationId: string) {
  return (await db
    .select({ id: scene3dWriteOperations.id })
    .from(scene3dWriteOperations)
    .where(eq(scene3dWriteOperations.id, operationId)))[0] !== undefined
}

async function insertBlobRefs(db: StageDb, rows: Array<(typeof scene3dBlobRefs.$inferInsert & { operationId: string })>) {
  if (rows.length === 0) return
  try {
    await db.insert(scene3dBlobRefs).values(rows).onConflictDoNothing()
  } catch {
    for (const row of rows) {
      try {
        await db.insert(scene3dBlobRefs).values(row).onConflictDoNothing()
      } catch (error) {
        if (await hasStageWriteOperation(db, row.operationId)) throw error
      }
    }
  }
}

async function insertDependencies(
  db: StageDb,
  rows: Array<(typeof scene3dSceneLibraryEntries.$inferInsert & { operationId: string })>,
) {
  if (rows.length === 0) return
  try {
    await db.insert(scene3dSceneLibraryEntries).values(rows).onConflictDoNothing()
  } catch {
    for (const row of rows) {
      try {
        await db.insert(scene3dSceneLibraryEntries).values(row).onConflictDoNothing()
      } catch (error) {
        if (await hasStageWriteOperation(db, row.operationId)) throw error
      }
    }
  }
}

async function recoverLegacyAuthority(db: StageDb) {
  const [entries, scenes] = await Promise.all([
    db.select().from(scene3dLibraryEntries).where(and(
      eq(scene3dLibraryEntries.referenceOperationId, ''),
      stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
    )),
    db.select().from(scene3dScenes).where(and(
      eq(scene3dScenes.referenceOperationId, ''),
      notExists(db.select().from(scene3dAuthorities).where(
        eq(scene3dAuthorities.sceneId, scene3dScenes.id),
      )),
      stageCloneVisible(db, scene3dScenes.cloneGroupId),
    )),
  ])
  for (const entry of entries) {
    await db.update(scene3dLibraryEntries).set({ referenceOperationId: createId('stageop') }).where(and(
      eq(scene3dLibraryEntries.id, entry.id),
      eq(scene3dLibraryEntries.referenceOperationId, ''),
    ))
  }
  for (const scene of scenes) {
    let blobRefs = scene.blobRefsJson
    if (blobRefs.length === 0 && scene.stateJson !== null) {
      const visible = await listVisibleStageBlobIds(db, scene.dramaId, true)
      blobRefs = [...collectStageLibraryReferences(scene.stateJson, [...visible])]
        .map((blobId) => ({ blobId, role: 'texture' as const }))
    }
    await db.update(scene3dScenes).set({
      blobRefsJson: blobRefs,
      referenceOperationId: createId('stageop'),
    }).where(and(
      eq(scene3dScenes.id, scene.id),
      eq(scene3dScenes.referenceOperationId, ''),
    ))
  }
}

export async function reconcileStageReferenceCaches(
  db: StageDb,
  preservePending = false,
  snapshot?: StageReferenceCacheSnapshot,
) {
  if (!preservePending && !snapshot) await recoverLegacyAuthority(db)
  const rows = snapshot ?? await createStageReferenceCacheSnapshot(db)
  if (!preservePending) {
    await db.delete(scene3dBlobRefs)
    await db.delete(scene3dSceneLibraryEntries)
    await db.delete(scene3dWriteOperations)
    const operations = new Map<string, typeof scene3dWriteOperations.$inferInsert>()
    for (const row of rows.blobRefs) {
      operations.set(row.operationId, {
        id: row.operationId,
        dramaId: row.dramaId,
        userId: row.userId,
        ownerType: row.ownerType,
        ownerId: row.ownerId,
        state: 'committed',
        createdAt: row.createdAt,
      })
    }
    for (const row of rows.dependencies) {
      operations.set(row.operationId, {
        id: row.operationId,
        dramaId: row.dramaId,
        userId: row.userId,
        ownerType: 'scene',
        ownerId: row.sceneId,
        state: 'committed',
        createdAt: row.createdAt,
      })
    }
    if (operations.size > 0) {
      await db.insert(scene3dWriteOperations).values([...operations.values()])
    }
    await insertBlobRefs(db, rows.blobRefs)
    await insertDependencies(db, rows.dependencies)
    return
  }

  const [currentBlobs, currentEntries, currentScenes] = await Promise.all([
    db.select({ id: scene3dBlobs.id }).from(scene3dBlobs),
    db.select({ id: scene3dLibraryEntries.id }).from(scene3dLibraryEntries).where(
      stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
    ),
    db.select({ id: scene3dScenes.id }).from(scene3dScenes).where(
      stageCloneVisible(db, scene3dScenes.cloneGroupId),
    ),
  ])
  const blobIds = new Set(currentBlobs.map((row) => row.id))
  const entryIds = new Set(currentEntries.map((row) => row.id))
  const sceneIds = new Set(currentScenes.map((row) => row.id))
  await insertBlobRefs(db, rows.blobRefs.filter((row) => blobIds.has(row.blobId)))
  await insertDependencies(db, rows.dependencies.filter((row) => (
    entryIds.has(row.entryId) && sceneIds.has(row.sceneId)
  )))
}

export async function listAuthoritativeStageBlobIds(db: StageDb) {
  const [archived, entries, scenes] = await Promise.all([
    db.select({ blobRefs: archives.blobRefsJson }).from(archives),
    db.select({ blobRefs: scene3dLibraryEntries.blobRefsJson }).from(scene3dLibraryEntries).where(
      stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
    ),
    db.select({ blobRefs: scene3dScenes.blobRefsJson }).from(scene3dScenes).where(
      stageCloneVisible(db, scene3dScenes.cloneGroupId),
    ),
  ])
  const blobIds = new Set<string>()
  for (const row of [...entries, ...scenes, ...archived]) {
    row.blobRefs.forEach((ref) => blobIds.add(ref.blobId))
  }
  return blobIds
}

export async function reapStageBlobs(
  db: StageDb,
  storage: ObjectStorage,
  candidateIds: Iterable<string>,
) {
  await reconcileStageReferenceCaches(db, true)
  const authoritativeBlobIds = await listAuthoritativeStageBlobIds(db)
  for (const blobId of new Set(candidateIds)) {
    if (authoritativeBlobIds.has(blobId)) continue
    const removed = await db
      .delete(scene3dBlobs)
      .where(and(
        eq(scene3dBlobs.id, blobId),
        notExists(db.select().from(scene3dBlobRefs).where(eq(scene3dBlobRefs.blobId, blobId))),
      ))
      .returning({ storageKey: scene3dBlobs.storageKey })
    if (removed[0]) await storage.delete(removed[0].storageKey)
  }
}
