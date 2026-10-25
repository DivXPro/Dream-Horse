import { createHash } from 'node:crypto'
import { and, eq, notExists } from 'drizzle-orm'
import { collectStageLibraryReferences, createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import {
  scene3dBlobGrants,
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
} from '../db/schema.js'
import { LOCAL_USER_ID } from '../identity.js'
import type { ObjectStorage } from '../storage/types.js'

export type StageDb = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>

export async function storeStageBlob(
  { db, storage }: { db: StageDb; storage: ObjectStorage },
  { workspaceId, buffer, mimeType }: { workspaceId: string; buffer: Buffer; mimeType: string },
) {
  const blobId = createHash('sha256').update(buffer).digest('hex')
  const storageKey = `stage/${blobId}`
  await db.insert(scene3dBlobs).values({
    id: blobId,
    workspaceId,
    userId: LOCAL_USER_ID,
    sha256: blobId,
    mimeType,
    sizeBytes: buffer.byteLength,
    storageKey,
    createdAt: Date.now(),
  }).onConflictDoNothing()
  await db.insert(scene3dBlobGrants).values({
    workspaceId,
    userId: LOCAL_USER_ID,
    blobId,
    createdAt: Date.now(),
  }).onConflictDoNothing()
  await storage.put(storageKey, buffer, mimeType)
  return { blobId }
}

export async function listVisibleStageBlobIds(
  db: StageDb,
  workspaceId: string,
  includeWorkspaceUploads = false,
) {
  const visible = new Set<string>()
  if (includeWorkspaceUploads) {
    const grants = await db
      .select({ blobId: scene3dBlobGrants.blobId })
      .from(scene3dBlobGrants)
      .where(eq(scene3dBlobGrants.workspaceId, workspaceId))
    grants.forEach((grant) => visible.add(grant.blobId))
  }

  const [entries, scenes] = await Promise.all([
    db.select({
      workspaceId: scene3dLibraryEntries.workspaceId,
      scope: scene3dLibraryEntries.scope,
      blobRefs: scene3dLibraryEntries.blobRefsJson,
    }).from(scene3dLibraryEntries),
    db.select({
      workspaceId: scene3dScenes.workspaceId,
      scope: scene3dScenes.scope,
      blobRefs: scene3dScenes.blobRefsJson,
    }).from(scene3dScenes),
  ])
  for (const entry of entries) {
    if (entry.workspaceId !== workspaceId && entry.scope !== 'global') continue
    entry.blobRefs.forEach((ref) => visible.add(ref.blobId))
  }
  for (const scene of scenes) {
    if (scene.workspaceId !== workspaceId && scene.scope !== 'global') continue
    scene.blobRefs.forEach((ref) => visible.add(ref.blobId))
  }
  return visible
}

function buildCommittedCacheRows(
  entries: Array<typeof scene3dLibraryEntries.$inferSelect>,
  scenes: Array<typeof scene3dScenes.$inferSelect>,
  blobIds: ReadonlySet<string>,
) {
  const entryIds = new Set(entries.map((entry) => entry.id))
  const now = Date.now()
  const blobRefs = new Map<string, typeof scene3dBlobRefs.$inferInsert>()
  const dependencies = new Map<string, typeof scene3dSceneLibraryEntries.$inferInsert>()
  for (const entry of entries) {
    for (const ref of entry.blobRefsJson) {
      if (!blobIds.has(ref.blobId)) continue
      blobRefs.set(`${entry.id}:${ref.blobId}:${ref.role}:${entry.referenceOperationId}`, {
        workspaceId: entry.workspaceId,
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
        workspaceId: scene.workspaceId,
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
        workspaceId: scene.workspaceId,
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
  const [entries, scenes, blobs, existingRefs, existingDependencies] = await Promise.all([
    db.select().from(scene3dLibraryEntries),
    db.select().from(scene3dScenes),
    db.select({ id: scene3dBlobs.id }).from(scene3dBlobs),
    db.select().from(scene3dBlobRefs).where(eq(scene3dBlobRefs.cacheState, 'committed')),
    db.select().from(scene3dSceneLibraryEntries).where(eq(scene3dSceneLibraryEntries.cacheState, 'committed')),
  ])
  const rows = buildCommittedCacheRows(entries, scenes, new Set(blobs.map((blob) => blob.id)))
  return { ...rows, existingRefs, existingDependencies }
}

type StageReferenceCacheSnapshot = Awaited<ReturnType<typeof createStageReferenceCacheSnapshot>>

async function recoverLegacyAuthority(db: StageDb) {
  const [entries, scenes] = await Promise.all([
    db.select().from(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.referenceOperationId, '')),
    db.select().from(scene3dScenes).where(eq(scene3dScenes.referenceOperationId, '')),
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
      const visible = await listVisibleStageBlobIds(db, scene.workspaceId, true)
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
  } else {
    const [currentBlobs, currentEntries, currentScenes] = await Promise.all([
      db.select({ id: scene3dBlobs.id }).from(scene3dBlobs),
      db.select({ id: scene3dLibraryEntries.id }).from(scene3dLibraryEntries),
      db.select({ id: scene3dScenes.id }).from(scene3dScenes),
    ])
    const blobIds = new Set(currentBlobs.map((row) => row.id))
    const entryIds = new Set(currentEntries.map((row) => row.id))
    const sceneIds = new Set(currentScenes.map((row) => row.id))
    const blobRefs = rows.blobRefs.filter((row) => blobIds.has(row.blobId))
    const dependencies = rows.dependencies.filter((row) => (
      entryIds.has(row.entryId) && sceneIds.has(row.sceneId)
    ))
    if (blobRefs.length > 0) {
      await db.insert(scene3dBlobRefs).values(blobRefs).onConflictDoNothing()
    }
    if (dependencies.length > 0) {
      await db.insert(scene3dSceneLibraryEntries).values(dependencies).onConflictDoNothing()
    }
    const refKeys = new Set(blobRefs.map((row) => (
      `${row.ownerType}:${row.ownerId}:${row.blobId}:${row.role}:${row.operationId}`
    )))
    for (const row of rows.existingRefs) {
      const key = `${row.ownerType}:${row.ownerId}:${row.blobId}:${row.role}:${row.operationId}`
      if (refKeys.has(key)) continue
      await db.delete(scene3dBlobRefs).where(and(
        eq(scene3dBlobRefs.ownerType, row.ownerType),
        eq(scene3dBlobRefs.ownerId, row.ownerId),
        eq(scene3dBlobRefs.blobId, row.blobId),
        eq(scene3dBlobRefs.role, row.role),
        eq(scene3dBlobRefs.operationId, row.operationId),
        eq(scene3dBlobRefs.cacheState, 'committed'),
      ))
    }
    const dependencyKeys = new Set(dependencies.map((row) => (
      `${row.sceneId}:${row.entryId}:${row.operationId}`
    )))
    for (const row of rows.existingDependencies) {
      const key = `${row.sceneId}:${row.entryId}:${row.operationId}`
      if (dependencyKeys.has(key)) continue
      await db.delete(scene3dSceneLibraryEntries).where(and(
        eq(scene3dSceneLibraryEntries.sceneId, row.sceneId),
        eq(scene3dSceneLibraryEntries.entryId, row.entryId),
        eq(scene3dSceneLibraryEntries.operationId, row.operationId),
        eq(scene3dSceneLibraryEntries.cacheState, 'committed'),
      ))
    }
    return
  }
  if (rows.blobRefs.length > 0) {
    await db.insert(scene3dBlobRefs).values(rows.blobRefs).onConflictDoNothing()
  }
  if (rows.dependencies.length > 0) {
    await db.insert(scene3dSceneLibraryEntries).values(rows.dependencies).onConflictDoNothing()
  }
}

export async function reapStageBlobs(
  db: StageDb,
  storage: ObjectStorage,
  candidateIds: Iterable<string>,
) {
  await reconcileStageReferenceCaches(db, true)
  for (const blobId of new Set(candidateIds)) {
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
