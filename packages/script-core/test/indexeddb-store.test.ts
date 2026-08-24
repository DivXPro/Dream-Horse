import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import {
  COMPACTION_UPDATE_COUNT,
  attachPersistence,
  createLocationAndAssignToScene,
  createMemoryEntityDictionary,
  createWorkspaceSession,
  openWorkspaceStore,
  restoreWorkspace,
  seedFeatureFilm,
} from '../src/index.js'
import type { UpdateRow, WorkspaceStore } from '../src/index.js'
import { describeWorkspaceStoreContract } from './contracts/workspace-store.contract.js'

describeWorkspaceStoreContract('dexie', async () => {
  const store = await openWorkspaceStore(`test-${crypto.randomUUID()}`)
  return { store, close: () => store.deleteDatabase() }
})

function failOnce(store: WorkspaceStore): WorkspaceStore {
  let failed = false
  return {
    ...store,
    async appendUpdates(workspaceId: string, updates: Parameters<WorkspaceStore['appendUpdates']>[1]) {
      if (!failed) {
        failed = true
        throw new Error('simulated write failure')
      }
      return store.appendUpdates(workspaceId, updates)
    },
  }
}

describe('indexeddb persistence', () => {
  it('restores state after snapshot plus append-only updates', async () => {
    const store = await openWorkspaceStore('test-db')
    const original = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    await attachPersistence(original, store).flush()
    const locationId = createLocationAndAssignToScene(original, dictionary, {
      sceneId: 'scene_001',
      name: '恢复地点',
    })
    await attachPersistence(original, store).flush()

    const restored = await restoreWorkspace(store, 'workspace_fixture')
    // The persisted workspace carries the scene reference; entity data is external.
    expect(restored.getScene('scene_001')?.locationId).toBe(locationId)
    expect(dictionary.getLocations().map((item) => item.name)).toContain('恢复地点')
  })

  it('reports a write failure without losing the in-memory edit', async () => {
    const store = await openWorkspaceStore('fail-db')
    const rejecting = failOnce(store)
    const original = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const persistence = attachPersistence(original, rejecting)
    await persistence.flush()
    createLocationAndAssignToScene(original, dictionary, { sceneId: 'scene_001', name: '失效写入' })
    await persistence.flush()

    expect(persistence.getStatus()).toEqual({ state: 'error', code: 'WRITE_FAILED' })
    expect(dictionary.getLocations().map((item) => item.name)).toContain('失效写入')
    expect(original.getScene('scene_001')?.locationId).toBeDefined()
  })

  it('compacts queued updates and keeps restoring correctly', async () => {
    const store = await openWorkspaceStore('compact-db')
    const session = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const persistence = attachPersistence(session, store)
    await persistence.flush()

    // Fill enough update rows directly to cross the compaction threshold.
    const rows: UpdateRow[] = []
    for (let i = 1; i <= COMPACTION_UPDATE_COUNT; i += 1) {
      rows.push({
        workspaceId: 'workspace_fixture',
        sequence: i,
        bytes: new Uint8Array([1]),
        createdAt: 0,
      })
    }
    await store.appendUpdates('workspace_fixture', rows)
    await persistence.flush()

    expect(await store.updateCount('workspace_fixture')).toBe(0)

    const locationId = createLocationAndAssignToScene(session, dictionary, {
      sceneId: 'scene_001',
      name: '压缩后地点',
    })
    await persistence.flush()
    const restored = await restoreWorkspace(store, 'workspace_fixture')
    expect(dictionary.getLocations().map((item) => item.name)).toContain('压缩后地点')
    expect(restored.getScene('scene_001')?.locationId).toBe(locationId)
  })

  it('skips a malformed newest update and opens the last valid snapshot', async () => {
    const store = await openWorkspaceStore('malformed-db')
    const original = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    await attachPersistence(original, store).flush()
    const locationId = createLocationAndAssignToScene(original, dictionary, {
      sceneId: 'scene_001',
      name: '完好地点',
    })
    await attachPersistence(original, store).flush()
    await store.appendUpdates('workspace_fixture', [
      {
        workspaceId: 'workspace_fixture',
        sequence: 99,
        bytes: new Uint8Array([0, 1, 2, 3]),
        createdAt: 0,
      },
    ])

    const restored = await restoreWorkspace(store, 'workspace_fixture')
    expect(restored.restoreWarnings).toHaveLength(1)
    expect(restored.restoreWarnings[0]?.code).toBe('INVALID_UPDATE')
    expect(dictionary.getLocations().map((item) => item.name)).toContain('完好地点')
    expect(restored.getScene('scene_001')?.locationId).toBe(locationId)
  })
})
