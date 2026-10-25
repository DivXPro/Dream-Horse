import { and, eq, or } from 'drizzle-orm'
import { createId, remapStageLibraryReferences } from '@dreamloom/script-core'
import type { StageLibraryEntry, StageScope } from '@dreamloom/script-core'
import { LOCAL_USER_ID } from '../identity.js'
import {
  scene3dBlobRefs,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
} from '../db/schema.js'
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

async function cloneScene(
  db: StageDb,
  source: SceneRow,
  target: CloneTarget,
): Promise<CloneResult<SceneRow>> {
  const referenced = new Set(source.libraryEntryIdsJson)
  const availableEntries = await db.select().from(scene3dLibraryEntries).where(
    source.scope === 'global'
      ? eq(scene3dLibraryEntries.scope, 'global')
      : or(
        eq(scene3dLibraryEntries.workspaceId, source.workspaceId),
        eq(scene3dLibraryEntries.scope, 'global'),
      ),
  )
  const entriesById = new Map(availableEntries.map((entry) => [entry.id, entry]))
  const missing = [...referenced].filter((id) => !entriesById.has(id))
  if (missing.length > 0) return failure('STAGE_DEPENDENCY_MISSING', missing)

  const idMap = new Map([...referenced].map((id) => [id, createId('stageasset')]))
  const publishedState = remapStageLibraryReferences(source.stateJson, idMap)
  const publishedDependencyIds = [...referenced].map((id) => idMap.get(id)!)
  const sceneId = createId('stage')
  const operationId = createId('stageop')
  const now = Date.now()
  const clonedEntryIds: string[] = []
  try {
    for (const sourceEntryId of referenced) {
      const sourceEntry = entriesById.get(sourceEntryId)!
      clonedEntryIds.push(idMap.get(sourceEntryId)!)
      await cloneEntry(db, sourceEntry, idMap.get(sourceEntryId)!, target, now)
    }
    await db.insert(scene3dWriteOperations).values({
      id: operationId,
      workspaceId: target.workspaceId,
      userId: LOCAL_USER_ID,
      ownerType: 'scene',
      ownerId: sceneId,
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
    throw error
  }
}

export async function publishStageScene(
  db: StageDb,
  workspaceId: string,
  sceneId: string,
): Promise<CloneResult<SceneRow>> {
  const source = await findSource(
    await db.select().from(scene3dScenes).where(eq(scene3dScenes.id, sceneId)),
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
    await db.select().from(scene3dScenes).where(eq(scene3dScenes.id, sourceSceneId)),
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
    await db.select().from(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.id, entryId)),
    workspaceId,
    sourceScope,
  )
  if (!source.ok) return source
  const id = createId('stageasset')
  try {
    const row = await cloneEntry(db, source.value, id, target, Date.now())
    return { ok: true, value: row }
  } catch (error) {
    await cleanupEntryClones(db, [id])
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
