import { createSharedAuthority, type AuthorityRecord } from '@dreamerbird/workbench/collaboration'
import { prepareStageMigration } from '@dreamloom/stage-runtime'
import { createId } from '@dreamloom/script-core'
import { and, desc, eq, exists, lt, notExists, type SQL } from 'drizzle-orm'
import { writeDbBatch, type Db } from '../../db/index.js'
import {
  dramas,
  scene3dAuthorities as authorities,
  scene3dArchivedVersions as archived,
  scene3dAuthorityArchives as archives,
  scene3dAuthorityVersions as versions,
  scene3dBlobRefs as blobs,
  scene3dSceneLibraryEntries as entries,
  scene3dScenes as scenes,
  scene3dWriteOperations as operations,
} from '../../db/schema.js'

export type SceneRow = typeof scenes.$inferSelect
export type AuthorityWrite = {
  userId: string
  canWrite: SQL
  // The host resolves these IDs against the actor's visible catalog.
  blobIds?: string[]
  entryIds?: string[]
}

export function isLegacyScene(db: Db) {
  return notExists(db.select({ id: authorities.sceneId }).from(authorities)
    .where(eq(authorities.sceneId, scenes.id)))
}

function scope(scene: SceneRow) {
  return and(eq(versions.dramaId, scene.dramaId), eq(versions.sceneId, scene.id))
}

export async function listVersions(db: Db, scene: SceneRow) {
  return db.select({
    revision: versions.revision,
    authorityRevision: versions.authorityRevision,
    createdAt: versions.createdAt,
  }).from(versions).where(scope(scene)).orderBy(desc(versions.revision))
}

async function readRecord(db: Db, scene: SceneRow, revision: number, guard?: SQL) {
  const [row] = await db.select().from(versions).where(and(scope(scene), eq(versions.revision, revision), guard))
  if (!row) return undefined
  const record = row.recordJson
  if (record.scene !== scene.id || record.incarnation !== row.incarnation ||
      record.revision !== row.authorityRevision || record.reservedFence !== row.reservedFence) {
    throw new Error('Authority record does not match its version')
  }
  return record
}

// Trusted maintenance only. Public version browsing is isolated to the
// current activation, even if a previous activation belongs to the same user.
export async function loadArchivedVersion(db: Db, scene: SceneRow, revision: number): Promise<AuthorityRecord | undefined> {
  const [head] = await db.select({ record: archives.recordJson }).from(archives).where(and(
    eq(archives.sceneId, scene.id), eq(archives.dramaId, scene.dramaId), eq(archives.revision, revision),
  ))
  if (head) return head.record
  const [row] = await db.select({ record: archived.recordJson }).from(archived).where(and(
    eq(archived.sceneId, scene.id), eq(archived.dramaId, scene.dramaId), eq(archived.revision, revision),
  ))
  return row?.record
}

export function loadVersion(db: Db, scene: SceneRow, revision: number): Promise<AuthorityRecord | undefined> {
  return readRecord(db, scene, revision)
}

export function loadAuthority(db: Db, scene: SceneRow): Promise<AuthorityRecord | undefined> {
  // A queued request may still hold a previous scene row after a commit.
  // Never reopen that historical version as the live authority.
  return readRecord(db, scene, scene.revision, exists(db.select({ id: scenes.id }).from(scenes).where(and(
    eq(scenes.id, scene.id), eq(scenes.dramaId, scene.dramaId),
    eq(scenes.revision, scene.revision), eq(scenes.collaboration, true),
  ))))
}

// CAS includes the durable fence high-water mark. Two writers can have the
// same scene and SDK revisions while competing to reserve a new fence range.
function writable(db: Db, scene: SceneRow, write: AuthorityWrite, previous?: AuthorityRecord) {
  return and(
    eq(scenes.id, scene.id), eq(scenes.dramaId, scene.dramaId),
    eq(scenes.revision, scene.revision), eq(scenes.collaboration, !!previous),
    eq(scenes.referenceOperationId, scene.referenceOperationId), write.canWrite,
    previous ? exists(db.select({ id: versions.sceneId }).from(versions).where(and(
      scope(scene), eq(versions.revision, scene.revision),
      eq(versions.incarnation, previous.incarnation), eq(versions.authorityRevision, previous.revision),
      eq(versions.reservedFence, previous.reservedFence),
    ))) : isLegacyScene(db),
  )
}

type Statements = Parameters<typeof writeDbBatch>[2]

export function initialAuthorityRows(
  db: Db,
  scene: Pick<SceneRow, 'id' | 'dramaId' | 'userId' | 'createdAt' | 'stateVersion' | 'stateJson' |
    'blobRefsJson' | 'libraryEntryIdsJson'>,
): Statements {
  const { id: sceneId, dramaId, userId, createdAt, stateVersion, stateJson, blobRefsJson, libraryEntryIdsJson } = scene
  const owner = { dramaId, userId, createdAt, sceneId }
  const record = createSharedAuthority({ scene: sceneId, state: stateJson, now: Date.now, ttl: 15_000 }).record()
  return [
    db.insert(authorities).values({
      ...owner, backupJson: { stateJson, stateVersion, blobRefsJson, libraryEntryIdsJson, revision: 0 },
    }),
    db.insert(versions).values({
      ...owner, revision: 1, incarnation: record.incarnation, authorityRevision: record.revision,
      reservedFence: record.reservedFence, recordJson: record,
    }),
  ]
}

export async function createAuthorityScene(
  db: Db,
  input: Pick<SceneRow, 'id' | 'name' | 'dramaId' | 'userId' | 'stateVersion' | 'createdAt'>,
  canWrite: SQL,
) {
  const { dramaId, createdAt } = input
  const scene = { ...input, stateJson: prepareStageMigration(null), blobRefsJson: [], libraryEntryIdsJson: [] }
  const guard = db.select({ id: dramas.id }).from(dramas).where(and(eq(dramas.id, dramaId), canWrite))
  return writeDbBatch(db, guard, [
    db.insert(scenes).values({ ...scene, scope: 'drama', collaboration: true, revision: 1, updatedAt: createdAt }),
    ...initialAuthorityRows(db, scene),
  ])
}

function pinReferences(
  db: Db, scene: SceneRow, owner: { dramaId: string; userId: string; createdAt: number },
  operationId: string, blobRefs: SceneRow['blobRefsJson'], entryIds: string[],
) {
  // Cache recovery omits operations with no dependencies. Recreate the
  // operation when a previously empty document first acquires an asset.
  const statements: Statements = [
    db.insert(operations).values({
      ...owner, id: operationId, ownerId: scene.id, ownerType: 'scene', state: 'committed',
    }).onConflictDoNothing(),
  ]
  const pinned = { ...owner, operationId, cacheState: 'committed' as const }
  if (entryIds.length) {
    statements.push(db.insert(entries).values(entryIds.map(entryId => ({
      ...pinned, sceneId: scene.id, entryId,
    }))).onConflictDoNothing())
  }
  if (blobRefs.length) {
    statements.push(db.insert(blobs).values(blobRefs.map(ref => ({
      ...pinned, ...ref, ownerId: scene.id, ownerType: 'scene' as const,
    }))).onConflictDoNothing())
  }
  return statements
}

async function appendVersion(
  db: Db, scene: SceneRow, previous: AuthorityRecord | undefined, record: AuthorityRecord, write: AuthorityWrite,
) {
  if (record.scene !== scene.id) return false
  const revision = scene.revision + 1
  const owner = { dramaId: scene.dramaId, userId: write.userId, createdAt: Date.now() }
  const statements: Statements = []
  if (!previous) {
    const { stateJson, stateVersion, blobRefsJson, libraryEntryIdsJson, revision } = scene
    statements.push(db.insert(authorities).values({
      ...owner, sceneId: scene.id,
      backupJson: { stateJson, stateVersion, blobRefsJson, libraryEntryIdsJson, revision },
    }))
  }
  statements.push(db.insert(versions).values({
    ...owner, sceneId: scene.id, revision, incarnation: record.incarnation,
    authorityRevision: record.revision, reservedFence: record.reservedFence, recordJson: record,
  }))

  // Recovery rebuilds the reference caches from scene columns. Pin the union
  // across all versions, including assets only needed for undo or rollback.
  const operationId = scene.referenceOperationId || createId('stageop')
  const libraryEntryIdsJson = [...new Set([...scene.libraryEntryIdsJson, ...(write.entryIds ?? [])])]
  const blobRefsJson = [...scene.blobRefsJson]
  const existing = new Set(blobRefsJson.map(ref => ref.blobId))
  for (const blobId of new Set(write.blobIds)) {
    if (!existing.has(blobId)) blobRefsJson.push({ blobId, role: 'texture' })
  }
  statements.push(...pinReferences(db, scene, owner, operationId, blobRefsJson, libraryEntryIdsJson))
  const guard = db.update(scenes).set({
    revision, updatedAt: owner.createdAt, stateJson: record.state, collaboration: true,
    blobRefsJson, libraryEntryIdsJson, referenceOperationId: operationId,
  }).where(writable(db, scene, write, previous)).returning({ id: scenes.id })
  return writeDbBatch(db, guard, statements)
}

export async function activateAuthority(db: Db, scene: SceneRow, record: AuthorityRecord, write: AuthorityWrite) {
  if (scene.collaboration || record.revision !== 0) return false
  return appendVersion(db, scene, undefined, record, write)
}

export async function restoreAuthority(
  db: Db, scene: SceneRow, previous: AuthorityRecord, record: AuthorityRecord, write: AuthorityWrite,
) {
  if (previous.incarnation === record.incarnation || record.revision !== 0) return false
  return appendVersion(db, scene, previous, record, write)
}

export async function saveAuthority(
  db: Db, scene: SceneRow, previous: AuthorityRecord, record: AuthorityRecord, write: AuthorityWrite,
) {
  if (record.scene !== scene.id || previous.incarnation !== record.incarnation ||
      record.reservedFence < previous.reservedFence) return false
  if (record.revision === previous.revision + 1) return appendVersion(db, scene, previous, record, write)
  if (record.revision !== previous.revision || record.reservedFence === previous.reservedFence) return false

  const guard = db.update(scenes).set({ revision: scene.revision })
    .where(writable(db, scene, write, previous)).returning({ id: scenes.id })
  return writeDbBatch(db, guard, [
    db.update(versions).set({ reservedFence: record.reservedFence, recordJson: record })
      .where(and(scope(scene), eq(versions.revision, scene.revision))),
  ])
}

export async function rollbackAuthority(db: Db, scene: SceneRow, previous: AuthorityRecord, write: AuthorityWrite) {
  const key = and(eq(authorities.sceneId, scene.id), eq(authorities.dramaId, scene.dramaId))
  const [row] = await db.select().from(authorities).where(key)
  if (!row) return false
  const owner = { dramaId: scene.dramaId, userId: write.userId, createdAt: Date.now() }
  // Keep the current operation and its full reference union for the archive.
  // A private save may freely replace the restored document's new operation.
  const operationId = createId('stageop')
  const backup = row.backupJson
  const guard = db.update(scenes).set({
    ...backup, collaboration: false, revision: scene.revision + 1, updatedAt: owner.createdAt,
    referenceOperationId: operationId,
  }).where(writable(db, scene, write, previous)).returning({ id: scenes.id })
  return writeDbBatch(db, guard, [
    db.insert(archives).values({
      ...owner, sceneId: scene.id, revision: scene.revision, recordJson: previous,
      referenceOperationId: scene.referenceOperationId, blobRefsJson: scene.blobRefsJson,
      libraryEntryIdsJson: scene.libraryEntryIdsJson,
    }),
    ...pinReferences(db, scene, owner, operationId, backup.blobRefsJson, backup.libraryEntryIdsJson),
    db.insert(archived).select(db.select().from(versions).where(and(
      scope(scene), lt(versions.revision, scene.revision),
    ))),
    db.delete(authorities).where(key),
  ])
}
