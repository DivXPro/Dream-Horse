import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { closeDb, createDb } from '../src/db/index.js'
import { scene3dBlobGrants, scene3dBlobs, scene3dLibraryEntries, scene3dScenes } from '../src/db/schema.js'
import { loadCatalog } from '../src/stage/authority/catalog.js'

const migrations = fileURLToPath(new URL('../drizzle/', import.meta.url))
test('catalog scopes assets, rejects unknown storage references, and allows removal of missing pins', async () => {
  const work = mkdtempSync(join(tmpdir(), 'stage-catalog-'))
  const db = createDb(join(work, 'app.db'), migrations)
  const blob = 'a'.repeat(64), hiddenBlob = 'b'.repeat(64)
  try {
    await db.insert(scene3dScenes).values({ id: 's', dramaId: 'd', userId: 'u', name: 'S', scope: 'drama',
      libraryEntryIdsJson: ['stageasset_missing'], blobRefsJson: [{ blobId: hiddenBlob, role: 'texture' }], createdAt: 1, updatedAt: 1 })
    await db.insert(scene3dBlobs).values([blob, hiddenBlob].map(id => ({ id, dramaId: 'other', userId: 'u', sha256: id, mimeType: 'image/png', sizeBytes: 1, storageKey: id, createdAt: 1 })))
    await db.insert(scene3dBlobGrants).values({ dramaId: 'd', userId: 'u', blobId: blob, createdAt: 1 })
    await db.insert(scene3dLibraryEntries).values([
      { id: 'stageasset_visible', dramaId: 'd', userId: 'u', kind: 'model', name: 'M', scope: 'drama', entryJson: { id: 'stageasset_visible', kind: 'model', name: 'M', rig: 'rig' }, createdAt: 1, updatedAt: 1 },
      { id: 'stageasset_hidden', dramaId: 'other', userId: 'u', kind: 'model', name: 'H', scope: 'drama', entryJson: { id: 'stageasset_hidden', kind: 'model', name: 'H', rig: 'rig' }, createdAt: 1, updatedAt: 1 },
    ])
    const [scene] = await db.select().from(scene3dScenes)
    const catalog = await loadCatalog(db, scene!)
    expect(catalog.context.models?.has('stageasset_visible')).toBe(true)
    expect(catalog.context.models?.has('stageasset_hidden')).toBe(false)
    expect(catalog.refs({ placements: JSON.stringify([{ libraryEntryId: 'stageasset_visible', textureId: blob }]) })).toEqual({ entryIds: ['stageasset_visible'], blobIds: [blob] })
    expect(() => catalog.refs({ placements: JSON.stringify([{ libraryEntryId: 'stageasset_hidden' }]) })).toThrow()
    expect(() => catalog.refs({ libraryEntryId: 'stageasset_unknown' })).toThrow()
    expect(() => catalog.refs({ materialOverrides: { body: { mapBlobId: 'c'.repeat(64) } } })).toThrow()
    expect(catalog.refs({})).toEqual({ entryIds: [], blobIds: [] })
  } finally { closeDb(db); rmSync(work, { recursive: true, force: true }) }
})
