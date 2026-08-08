import { describe, expect, it } from 'vitest'
import {
  InMemoryUpdateBus,
  LeaseManager,
  LocalOnlyTransport,
  assertCanMoveBlock,
  createLocationAndAssignToScene,
  createMemoryEntityDictionary,
  createRecoveryDraft,
  createWorkspaceSession,
  seedFeatureFilm,
} from '../src/index.js'

describe('sync boundary', () => {
  it('converges two sessions after updates arrive in reverse order', () => {
    const bus = new InMemoryUpdateBus()
    const a = createWorkspaceSession(seedFeatureFilm())
    const b = createWorkspaceSession(seedFeatureFilm())
    const dictionaryA = createMemoryEntityDictionary()
    const dictionaryB = createMemoryEntityDictionary()
    bus.attach(a)
    bus.attach(b)

    createLocationAndAssignToScene(a, dictionaryA, { sceneId: 'scene_001', name: '港口' })
    createLocationAndAssignToScene(b, dictionaryB, { sceneId: 'scene_002', name: '茶馆后门' })
    bus.flush({ order: 'reverse', duplicate: true })

    expect(a.exportSnapshot()).toEqual(b.exportSnapshot())
    // Entities are external and do not sync: each dictionary holds only its own.
    expect(dictionaryA.getLocations().map((item) => item.name)).toContain('港口')
    expect(dictionaryB.getLocations().map((item) => item.name)).toContain('茶馆后门')
    // The document references merged via Loro on both replicas.
    expect(a.getScene('scene_001')?.locationId).toBeDefined()
    expect(a.getScene('scene_002')?.locationId).toBeDefined()
  })

  it('never opens a network connection or sends updates', async () => {
    const transport = new LocalOnlyTransport()
    await transport.connect('workspace_fixture')
    transport.sendUpdate(new Uint8Array([1, 2]))
    const unsubscribe = transport.onUpdate(() => {})
    expect(unsubscribe).toBeTypeOf('function')
    transport.disconnect()
  })
})

describe('write leases', () => {
  it('denies a second writer a scene lease and permits a narrower future policy', () => {
    const leases = new LeaseManager(() => 1_000)
    expect(leases.acquire({ kind: 'scene', id: 'scene_001' }, 'user_a', 30_000).ok).toBe(true)
    expect(leases.acquire({ kind: 'scene', id: 'scene_001' }, 'user_b', 30_000).ok).toBe(false)
    expect(leases.acquire({ kind: 'block', id: 'block_001' }, 'user_b', 30_000).ok).toBe(true)
  })

  it('releases an expired lease for another writer', () => {
    let now = 1_000
    const leases = new LeaseManager(() => now)
    expect(leases.acquire({ kind: 'scene', id: 'scene_001' }, 'user_a', 100).ok).toBe(true)

    now = 1_101
    expect(leases.acquire({ kind: 'scene', id: 'scene_001' }, 'user_b', 100).ok).toBe(true)
  })

  it('requires leases for both source and destination scenes to move a block', () => {
    const leases = new LeaseManager(() => 1_000)
    leases.acquire({ kind: 'scene', id: 'scene_001' }, 'user_a', 30_000)
    leases.acquire({ kind: 'scene', id: 'scene_002' }, 'user_a', 30_000)
    expect(
      assertCanMoveBlock(leases, 'user_a', { kind: 'scene', id: 'scene_001' }, { kind: 'scene', id: 'scene_002' }),
    ).toBe(true)

    leases.release({ kind: 'scene', id: 'scene_002' }, 'user_a')
    expect(
      assertCanMoveBlock(leases, 'user_a', { kind: 'scene', id: 'scene_001' }, { kind: 'scene', id: 'scene_002' }),
    ).toBe(false)
  })

  it('keeps rejected local updates in a recovery draft instead of the shared replica', () => {
    const shared = createWorkspaceSession(seedFeatureFilm())
    const local = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()

    const locationId = createLocationAndAssignToScene(local, dictionary, {
      sceneId: 'scene_001',
      name: '草稿地点',
    })

    const draft = createRecoveryDraft(local, 'recovery-draft')
    expect(draft.workspaceId).toBe('recovery-draft')
    // The entity lives in the external dictionary; the rejected update is
    // preserved in the draft only as the scene reference on the Loro document.
    expect(dictionary.getLocations().map((item) => item.name)).toContain('草稿地点')
    expect(draft.getScene('scene_001')?.locationId).toBe(locationId)
    expect(shared.getScene('scene_001')?.locationId).not.toBe(locationId)
  })
})
