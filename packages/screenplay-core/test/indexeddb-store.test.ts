import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import {
  COMPACTION_UPDATE_COUNT,
  attachPersistence,
  createLocationAndAssignToScene,
  createWorkspaceSession,
  openWorkspaceStore,
  restoreWorkspace,
  seedFeatureFilm,
} from '../src/index.js'
import type { UpdateRow, WorkspaceStore } from '../src/index.js'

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
    await attachPersistence(original, store).flush()
    createLocationAndAssignToScene(original, { sceneId: 'scene_001', name: '恢复地点' })
    await attachPersistence(original, store).flush()

    const restored = await restoreWorkspace(store, 'workspace_fixture')
    expect(restored.getScene('scene_001')?.locationId).toBeDefined()
    expect(restored.getLocations().map((item) => item.name)).toContain('恢复地点')
  })

  it('reports a write failure without losing the in-memory edit', async () => {
    const store = await openWorkspaceStore('fail-db')
    const rejecting = failOnce(store)
    const original = createWorkspaceSession(seedFeatureFilm())
    const persistence = attachPersistence(original, rejecting)
    await persistence.flush()
    createLocationAndAssignToScene(original, { sceneId: 'scene_001', name: '失效写入' })
    await persistence.flush()

    expect(persistence.getStatus()).toEqual({ state: 'error', code: 'WRITE_FAILED' })
    expect(original.getLocations().map((item) => item.name)).toContain('失效写入')
  })

  it('compacts queued updates and keeps restoring correctly', async () => {
    const store = await openWorkspaceStore('compact-db')
    const session = createWorkspaceSession(seedFeatureFilm())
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

    createLocationAndAssignToScene(session, { sceneId: 'scene_001', name: '压缩后地点' })
    await persistence.flush()
    const restored = await restoreWorkspace(store, 'workspace_fixture')
    expect(restored.getLocations().map((item) => item.name)).toContain('压缩后地点')
  })

  it('skips a malformed newest update and opens the last valid snapshot', async () => {
    const store = await openWorkspaceStore('malformed-db')
    const original = createWorkspaceSession(seedFeatureFilm())
    await attachPersistence(original, store).flush()
    createLocationAndAssignToScene(original, { sceneId: 'scene_001', name: '完好地点' })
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
    expect(restored.getLocations().map((item) => item.name)).toContain('完好地点')
  })
})
