import { and, eq, inArray, or } from 'drizzle-orm'
import { createId, remapStageLibraryReferences } from '@dreamloom/script-core'
import type { StageBlobRef, StageLibraryEntry, StageScope } from '@dreamloom/script-core'
import { LOCAL_USER_ID } from '../identity.js'
import {
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dCloneGroups,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
} from '../db/schema.js'
import { stageCloneVisible } from './blobs.js'
import type { StageDb } from './blobs.js'

type SceneRow = typeof scene3dScenes.$inferSelect
type EntryRow = typeof scene3dLibraryEntries.$inferSelect
type CloneFailure = {
  ok: false
  code: 'NOT_FOUND' | 'INVALID_SOURCE' | 'STAGE_DEPENDENCY_MISSING'
  missing?: string[]
}
type CloneResult<T> = { ok: true; value: T } | CloneFailure

type CloneTarget = {
  workspaceId: string
  scope: StageScope
}

function failure(code: CloneFailure['code'], missing?: string[]): CloneFailure {
  return { ok: false, code, ...(missing === undefined ? {} : { missing }) }
}

async function findSource<T extends SceneRow | EntryRow>(
  rows: T[],
  workspaceId: string,
  sourceScope: StageScope,
): Promise<CloneResult<T>> {
  const source = rows[0]
  if (!source) return failure('NOT_FOUND')
  if (source.scope !== sourceScope) return failure('INVALID_SOURCE')
  if (sourceScope === 'workspace' && source.workspaceId !== workspaceId) return failure('NOT_FOUND')
  return { ok: true, value: source }
}

async function cloneEntry(
  db: StageDb,
  source: EntryRow,
  id: string,
  groupId: string,
  target: CloneTarget,
  now: number,
) {
  const operationId = createId('stageop')
  await db.insert(scene3dWriteOperations).values({
    id: operationId,
    workspaceId: target.workspaceId,
    userId: LOCAL_USER_ID,
    ownerType: 'library_entry',
    ownerId: id,
    cloneGroupId: groupId,
    createdAt: now,
  })
  if (source.blobRefsJson.length > 0) {
    await db.insert(scene3dBlobRefs).values(source.blobRefsJson.map((ref) => ({
      workspaceId: target.workspaceId,
      userId: LOCAL_USER_ID,
      ownerType: 'library_entry' as const,
      ownerId: id,
      blobId: ref.blobId,
      role: ref.role,
      operationId,
      createdAt: now,
    })))
  }
  const sourceJson = source.entryJson as StageLibraryEntry
  const entryJson = { ...structuredClone(sourceJson), id }
  const rows = await db.insert(scene3dLibraryEntries).values({
    id,
    workspaceId: target.workspaceId,
    userId: LOCAL_USER_ID,
    kind: source.kind,
    name: source.name,
    scope: target.scope,
    sourceEntryId: source.id,
    entryJson,
    blobRefsJson: source.blobRefsJson,
    referenceOperationId: operationId,
    cloneGroupId: groupId,
    createdAt: now,
    updatedAt: now,
  }).returning()
  const row = rows[0]
  if (!row) throw new Error('library entry clone returned no row')
  await db.update(scene3dWriteOperations).set({ state: 'committed' }).where(
    eq(scene3dWriteOperations.id, operationId),
  )
  await db.update(scene3dBlobRefs).set({ cacheState: 'committed' }).where(and(
    eq(scene3dBlobRefs.ownerType, 'library_entry'),
    eq(scene3dBlobRefs.ownerId, id),
    eq(scene3dBlobRefs.operationId, operationId),
  ))
  return row
}

async function cleanupEntryClones(db: StageDb, ids: string[]) {
  for (const id of ids) {
    await db.delete(scene3dBlobRefs).where(and(
      eq(scene3dBlobRefs.ownerType, 'library_entry'),
      eq(scene3dBlobRefs.ownerId, id),
    ))
    await db.delete(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.id, id))
    await db.delete(scene3dWriteOperations).where(and(
      eq(scene3dWriteOperations.ownerType, 'library_entry'),
      eq(scene3dWriteOperations.ownerId, id),
    ))
  }
}

async function listMissingBlobIds(db: StageDb, refs: StageBlobRef[]) {
  const referenced = [...new Set(refs.map((ref) => ref.blobId))]
  if (referenced.length === 0) return []
  const rows = await db.select({ id: scene3dBlobs.id }).from(scene3dBlobs).where(
    inArray(scene3dBlobs.id, referenced),
  )
  const existing = new Set(rows.map((row) => row.id))
  return referenced.filter((id) => !existing.has(id))
}

async function cloneScene(
  db: StageDb,
  source: SceneRow,
  target: CloneTarget,
): Promise<CloneResult<SceneRow>> {
  const referenced = new Set(source.libraryEntryIdsJson)
  const availableEntries = await db.select().from(scene3dLibraryEntries).where(and(
    source.scope === 'global'
      ? eq(scene3dLibraryEntries.scope, 'global')
      : or(
        eq(scene3dLibraryEntries.workspaceId, source.workspaceId),
        eq(scene3dLibraryEntries.scope, 'global'),
      ),
    stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
  ))
  const entriesById = new Map(availableEntries.map((entry) => [entry.id, entry]))
  const missing = [...referenced].filter((id) => !entriesById.has(id))
  if (missing.length > 0) return failure('STAGE_DEPENDENCY_MISSING', missing)
  const missingBlobs = await listMissingBlobIds(db, [
    ...source.blobRefsJson,
    ...[...referenced].flatMap((id) => entriesById.get(id)!.blobRefsJson),
  ])
  if (missingBlobs.length > 0) return failure('STAGE_DEPENDENCY_MISSING', missingBlobs)

  const idMap = new Map([...referenced].map((id) => [id, createId('stageasset')]))
  const publishedState = remapStageLibraryReferences(source.stateJson, idMap)
  const publishedDependencyIds = [...referenced].map((id) => idMap.get(id)!)
  const sceneId = createId('stage')
  const groupId = createId('stageclone')
  const operationId = createId('stageop')
  const now = Date.now()
  const clonedEntryIds: string[] = []
  try {
    await db.insert(scene3dCloneGroups).values({
      id: groupId,
      workspaceId: target.workspaceId,
      userId: LOCAL_USER_ID,
      createdAt: now,
    })
    for (const sourceEntryId of referenced) {
      const sourceEntry = entriesById.get(sourceEntryId)!
      clonedEntryIds.push(idMap.get(sourceEntryId)!)
      await cloneEntry(db, sourceEntry, idMap.get(sourceEntryId)!, groupId, target, now)
    }
    await db.insert(scene3dWriteOperations).values({
      id: operationId,
      workspaceId: target.workspaceId,
      userId: LOCAL_USER_ID,
      ownerType: 'scene',
      ownerId: sceneId,
      cloneGroupId: groupId,
      createdAt: now,
    })
    if (source.blobRefsJson.length > 0) {
      await db.insert(scene3dBlobRefs).values(source.blobRefsJson.map((ref) => ({
        workspaceId: target.workspaceId,
        userId: LOCAL_USER_ID,
        ownerType: 'scene' as const,
        ownerId: sceneId,
        blobId: ref.blobId,
        role: ref.role,
        operationId,
        createdAt: now,
      })))
    }
    const rows = await db.insert(scene3dScenes).values({
      id: sceneId,
      workspaceId: target.workspaceId,
      userId: LOCAL_USER_ID,
      name: source.name,
      scope: target.scope,
      sourceSceneId: source.id,
      stateJson: publishedState,
      stateVersion: source.stateVersion,
      blobRefsJson: source.blobRefsJson,
      referenceOperationId: operationId,
      libraryEntryIdsJson: publishedDependencyIds,
      cloneGroupId: groupId,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    }).returning()
    const row = rows[0]
    if (!row) throw new Error('scene clone returned no row')
    if (publishedDependencyIds.length > 0) {
      await db.insert(scene3dSceneLibraryEntries).values(publishedDependencyIds.map((entryId) => ({
        workspaceId: target.workspaceId,
        userId: LOCAL_USER_ID,
        sceneId,
        entryId,
        operationId,
        createdAt: now,
      })))
    }
    await db.update(scene3dWriteOperations).set({ state: 'committed' }).where(
      eq(scene3dWriteOperations.id, operationId),
    )
    await db.update(scene3dBlobRefs).set({ cacheState: 'committed' }).where(and(
      eq(scene3dBlobRefs.ownerType, 'scene'),
      eq(scene3dBlobRefs.ownerId, sceneId),
      eq(scene3dBlobRefs.operationId, operationId),
    ))
    await db.update(scene3dSceneLibraryEntries).set({ cacheState: 'committed' }).where(and(
      eq(scene3dSceneLibraryEntries.sceneId, sceneId),
      eq(scene3dSceneLibraryEntries.operationId, operationId),
    ))
    const committed = await db.update(scene3dCloneGroups).set({
      state: 'committed',
      committedAt: Date.now(),
    }).where(and(
      eq(scene3dCloneGroups.id, groupId),
      eq(scene3dCloneGroups.state, 'pending'),
    )).returning({ id: scene3dCloneGroups.id })
    if (!committed[0]) throw new Error('clone group commit returned no row')
    return { ok: true, value: row }
  } catch (error) {
    await db.delete(scene3dScenes).where(eq(scene3dScenes.id, sceneId))
    await db.delete(scene3dBlobRefs).where(and(
      eq(scene3dBlobRefs.ownerType, 'scene'),
      eq(scene3dBlobRefs.ownerId, sceneId),
    ))
    await db.delete(scene3dWriteOperations).where(and(
      eq(scene3dWriteOperations.ownerType, 'scene'),
      eq(scene3dWriteOperations.ownerId, sceneId),
    ))
    await cleanupEntryClones(db, clonedEntryIds)
    await db.delete(scene3dCloneGroups).where(eq(scene3dCloneGroups.id, groupId))
    throw error
  }
}

export async function publishStageScene(
  db: StageDb,
  workspaceId: string,
  sceneId: string,
): Promise<CloneResult<SceneRow>> {
  const source = await findSource(
    await db.select().from(scene3dScenes).where(and(
      eq(scene3dScenes.id, sceneId),
      stageCloneVisible(db, scene3dScenes.cloneGroupId),
    )),
    workspaceId,
    'workspace',
  )
  if (!source.ok) return source
  return cloneScene(db, source.value, { workspaceId: 'global', scope: 'global' })
}

export async function importStageScene(
  db: StageDb,
  workspaceId: string,
  sourceSceneId: string,
): Promise<CloneResult<SceneRow>> {
  const source = await findSource(
    await db.select().from(scene3dScenes).where(and(
      eq(scene3dScenes.id, sourceSceneId),
      stageCloneVisible(db, scene3dScenes.cloneGroupId),
    )),
    workspaceId,
    'global',
  )
  if (!source.ok) return source
  return cloneScene(db, source.value, { workspaceId, scope: 'workspace' })
}

async function cloneSingleEntry(
  db: StageDb,
  workspaceId: string,
  entryId: string,
  sourceScope: StageScope,
  target: CloneTarget,
): Promise<CloneResult<EntryRow>> {
  const source = await findSource(
    await db.select().from(scene3dLibraryEntries).where(and(
      eq(scene3dLibraryEntries.id, entryId),
      stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
    )),
    workspaceId,
    sourceScope,
  )
  if (!source.ok) return source
  const missingBlobs = await listMissingBlobIds(db, source.value.blobRefsJson)
  if (missingBlobs.length > 0) return failure('STAGE_DEPENDENCY_MISSING', missingBlobs)
  const id = createId('stageasset')
  const groupId = createId('stageclone')
  const now = Date.now()
  try {
    await db.insert(scene3dCloneGroups).values({
      id: groupId,
      workspaceId: target.workspaceId,
      userId: LOCAL_USER_ID,
      createdAt: now,
    })
    const row = await cloneEntry(db, source.value, id, groupId, target, now)
    const committed = await db.update(scene3dCloneGroups).set({
      state: 'committed',
      committedAt: Date.now(),
    }).where(and(
      eq(scene3dCloneGroups.id, groupId),
      eq(scene3dCloneGroups.state, 'pending'),
    )).returning({ id: scene3dCloneGroups.id })
    if (!committed[0]) throw new Error('clone group commit returned no row')
    return { ok: true, value: row }
  } catch (error) {
    await cleanupEntryClones(db, [id])
    await db.delete(scene3dCloneGroups).where(eq(scene3dCloneGroups.id, groupId))
    throw error
  }
}

export async function publishStageLibraryEntry(
  db: StageDb,
  workspaceId: string,
  entryId: string,
) {
  return cloneSingleEntry(db, workspaceId, entryId, 'workspace', {
    workspaceId: 'global',
    scope: 'global',
  })
}

export async function importStageLibraryEntry(
  db: StageDb,
  workspaceId: string,
  sourceEntryId: string,
) {
  return cloneSingleEntry(db, workspaceId, sourceEntryId, 'global', {
    workspaceId,
    scope: 'workspace',
  })
}

export async function recoverStageCloneGroups(db: StageDb) {
  const pendingGroups = await db.select().from(scene3dCloneGroups).where(
    eq(scene3dCloneGroups.state, 'pending'),
  )
  for (const group of pendingGroups) {
    const operations = await db.select({ id: scene3dWriteOperations.id }).from(scene3dWriteOperations).where(
      eq(scene3dWriteOperations.cloneGroupId, group.id),
    )
    const operationIds = operations.map((operation) => operation.id)
    if (operationIds.length > 0) {
      await db.delete(scene3dBlobRefs).where(inArray(scene3dBlobRefs.operationId, operationIds))
      await db.delete(scene3dSceneLibraryEntries).where(
        inArray(scene3dSceneLibraryEntries.operationId, operationIds),
      )
    }
    const scenes = await db.select({ id: scene3dScenes.id }).from(scene3dScenes).where(
      eq(scene3dScenes.cloneGroupId, group.id),
    )
    for (const scene of scenes) {
      await db.delete(scene3dBlobRefs).where(and(
        eq(scene3dBlobRefs.ownerType, 'scene'),
        eq(scene3dBlobRefs.ownerId, scene.id),
      ))
      await db.delete(scene3dScenes).where(eq(scene3dScenes.id, scene.id))
      await db.delete(scene3dWriteOperations).where(and(
        eq(scene3dWriteOperations.ownerType, 'scene'),
        eq(scene3dWriteOperations.ownerId, scene.id),
      ))
    }
    const entries = await db.select({ id: scene3dLibraryEntries.id }).from(scene3dLibraryEntries).where(
      eq(scene3dLibraryEntries.cloneGroupId, group.id),
    )
    for (const entry of entries) {
      await db.delete(scene3dBlobRefs).where(and(
        eq(scene3dBlobRefs.ownerType, 'library_entry'),
        eq(scene3dBlobRefs.ownerId, entry.id),
      ))
      await db.delete(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.id, entry.id))
      await db.delete(scene3dWriteOperations).where(and(
        eq(scene3dWriteOperations.ownerType, 'library_entry'),
        eq(scene3dWriteOperations.ownerId, entry.id),
      ))
    }
    await db.delete(scene3dWriteOperations).where(eq(scene3dWriteOperations.cloneGroupId, group.id))
    await db.delete(scene3dCloneGroups).where(eq(scene3dCloneGroups.id, group.id))
  }
}
