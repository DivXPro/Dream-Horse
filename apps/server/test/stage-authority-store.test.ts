import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AuthorityRecord } from '@dreamerbird/workbench/collaboration'
import { eq } from 'drizzle-orm'
import { expect, test } from 'vitest'
import { listAuthoritativeStageBlobIds, reconcileStageReferenceCaches } from '../src/stage/blobs.js'
import { closeDb, createDb } from '../src/db/index.js'
import { scene3dBlobRefs, scene3dBlobs, scene3dScenes as scenes } from '../src/db/schema.js'
import {
  activateAuthority, isLegacyScene, listVersions, loadArchivedVersion, loadAuthority, loadVersion,
  restoreAuthority, rollbackAuthority, saveAuthority,
} from '../src/stage/authority/store.js'

const migrations = fileURLToPath(new URL('../drizzle/', import.meta.url))
const original = {
  id: 'stage1', dramaId: 'd', userId: 'u', name: 'Stage', scope: 'drama' as const,
  stateJson: { legacy: true }, libraryEntryIdsJson: [], revision: 20, createdAt: 1, updatedAt: 1,
}
const initial: AuthorityRecord = {
  scene: original.id, incarnation: 'first', revision: 0, state: { upgraded: true }, versions: {},
  audit: [], histories: {}, requests: {}, barrier: 0, reservedFence: 0,
}
const write = { userId: 'u', canWrite: eq(scenes.dramaId, 'd') }

test('activation, fence CAS, restart, version restore and migration rollback keep distinct revisions', async () => {
  const work = mkdtempSync(join(tmpdir(), 'stage-authority-'))
  const path = join(work, 'app.db')
  let db = createDb(path, migrations)
  const read = async () => (await db.select().from(scenes))[0]!
  try {
    await db.insert(scenes).values(original)
    const legacy = await read()
    expect(await db.select().from(scenes).where(isLegacyScene(db))).toEqual([legacy])
    expect(await activateAuthority(db, legacy, initial, { ...write, canWrite: eq(scenes.dramaId, 'other') })).toBe(false)
    expect(await activateAuthority(db, legacy, initial, write)).toBe(true)
    expect(await activateAuthority(db, legacy, initial, write)).toBe(false)
    expect(await db.select().from(scenes).where(isLegacyScene(db))).toEqual([])
    const active = await read()
    expect(active).toMatchObject({ collaboration: true, revision: 21, stateJson: initial.state })
    const reserved = { ...initial, reservedFence: 1024 }
    expect(await saveAuthority(db, active, initial, reserved, write)).toBe(true)
    expect(await saveAuthority(db, active, initial, reserved, write)).toBe(false)
    expect(await rollbackAuthority(db, active, initial, write)).toBe(false)
    expect(await read()).toEqual(active)

    const next = { ...reserved, revision: 1, state: { texture: 'blob' },
      requests: { id: { revision: 1, signature: 'signature' } } }
    await reconcileStageReferenceCaches(db)
    const withBlob = { ...write, blobIds: ['blob'] }
    await expect(saveAuthority(db, active, reserved, next, withBlob)).rejects.toThrow()
    expect(await read()).toEqual(active)
    expect(await loadAuthority(db, active)).toEqual(reserved)
    await db.insert(scene3dBlobs).values({
      id: 'blob', dramaId: 'd', sha256: 'abc', mimeType: 'image/png', sizeBytes: 10, storageKey: 'b', createdAt: 1,
    })
    expect(await saveAuthority(db, active, reserved, next, withBlob)).toBe(true)
    expect(await saveAuthority(db, active, reserved, next, withBlob)).toBe(false)
    closeDb(db)
    db = createDb(path, migrations)
    const edited = await read()
    expect(await loadAuthority(db, edited)).toEqual(next)
    expect(await loadAuthority(db, active)).toBeUndefined()
    expect(await loadVersion(db, edited, 21)).toEqual(reserved)
    expect(await listVersions(db, edited)).toMatchObject([
      { revision: 22, authorityRevision: 1 }, { revision: 21, authorityRevision: 0 },
    ])
    const restored = { ...initial, incarnation: 'second' }
    expect(await restoreAuthority(db, edited, next, restored, write)).toBe(true)
    const current = await read()
    expect(current).toMatchObject({ revision: 23, blobRefsJson: [{ blobId: 'blob' }] })
    expect(await loadAuthority(db, current)).toEqual(restored)
    expect(await db.select().from(scene3dBlobRefs)).toHaveLength(1)
    expect(await rollbackAuthority(db, current, restored, write)).toBe(true)
    expect(await read()).toMatchObject({ collaboration: false, revision: 24, stateJson: original.stateJson, blobRefsJson: [] })
    expect(await listVersions(db, current)).toEqual([])
    await reconcileStageReferenceCaches(db)
    expect(await db.select().from(scene3dBlobRefs)).toHaveLength(1)
    expect(await listAuthoritativeStageBlobIds(db)).toEqual(new Set(['blob']))
    expect(await loadArchivedVersion(db, current, 22)).toEqual(next)
    expect(await loadArchivedVersion(db, current, 23)).toEqual(restored)
    await db.update(scenes).set({ revision: 25, stateJson: { private: true } }).where(isLegacyScene(db))
    const reopened = await read()
    expect(reopened.revision).toBe(25)
    const fresh = { ...initial, incarnation: 'third' }
    expect(await activateAuthority(db, reopened, fresh, write)).toBe(true)
    const reactivated = await read()
    expect(await listVersions(db, reactivated)).toMatchObject([{ revision: 26 }])
    expect(await loadVersion(db, reactivated, 22)).toBeUndefined()
    expect(await loadArchivedVersion(db, reactivated, 22)).toEqual(next)
    expect(await rollbackAuthority(db, reactivated, fresh, write)).toBe(true)
    expect((await read()).stateJson).toEqual({ private: true })
    expect(await loadArchivedVersion(db, reactivated, 26)).toEqual(fresh)
  } finally {
    closeDb(db)
    rmSync(work, { recursive: true, force: true })
  }
})

test('protocol 4 cannot silently adopt a legacy shared scene', async () => {
  const db = createDb(':memory:', migrations)
  try {
    await db.insert(scenes).values({ ...original, collaboration: true })
    const [scene] = await db.select().from(scenes)
    expect(await activateAuthority(db, scene!, initial, write)).toBe(false)
    expect(await db.select().from(scenes).where(isLegacyScene(db))).toEqual([scene])
  } finally { closeDb(db) }
})
