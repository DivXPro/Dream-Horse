import { createHash } from 'node:crypto'
import { and, eq, notExists } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import {
  scene3dBlobGrants,
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dLibraryEntries,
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

  const [refs, globalEntries, globalScenes] = await Promise.all([
    db.select({
      workspaceId: scene3dBlobRefs.workspaceId,
      ownerType: scene3dBlobRefs.ownerType,
      ownerId: scene3dBlobRefs.ownerId,
      blobId: scene3dBlobRefs.blobId,
    }).from(scene3dBlobRefs),
    db.select({ id: scene3dLibraryEntries.id })
      .from(scene3dLibraryEntries)
      .where(eq(scene3dLibraryEntries.scope, 'global')),
    db.select({ id: scene3dScenes.id })
      .from(scene3dScenes)
      .where(eq(scene3dScenes.scope, 'global')),
  ])
  const globalEntryIds = new Set(globalEntries.map((entry) => entry.id))
  const globalSceneIds = new Set(globalScenes.map((scene) => scene.id))
  for (const ref of refs) {
    if (
      ref.workspaceId === workspaceId
      || (ref.ownerType === 'library_entry' && globalEntryIds.has(ref.ownerId))
      || (ref.ownerType === 'scene' && globalSceneIds.has(ref.ownerId))
    ) {
      visible.add(ref.blobId)
    }
  }
  return visible
}

export async function reapStageBlobs(
  db: StageDb,
  storage: ObjectStorage,
  candidateIds: Iterable<string>,
) {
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
