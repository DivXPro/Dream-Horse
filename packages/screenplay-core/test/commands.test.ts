import { describe, expect, it } from 'vitest'
import {
  createLocationAndAssignToScene,
  createMemoryEntityDictionary,
  createScene,
  createWorkspaceSession,
  redo,
  seedFeatureFilm,
  undo,
} from '../src/index.js'

describe('workspace commands', () => {
  it('creates a location and scene reference in one observable change', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    const events: number[] = []
    session.subscribe(() => events.push(1))

    const locationId = createLocationAndAssignToScene(session, dictionary, {
      sceneId: 'scene_001',
      name: '旧货码头巷道',
    })

    expect(dictionary.getLocation(locationId)?.name).toBe('旧货码头巷道')
    expect(session.getScene('scene_001')?.locationId).toBe(locationId)
    expect(events).toHaveLength(1)
  })

  it('keeps IDs unchanged when importing duplicate and out-of-order updates', () => {
    const source = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    createLocationAndAssignToScene(source, dictionary, { sceneId: 'scene_001', name: '新地点' })
    const update = source.exportUpdate()
    const replica = createWorkspaceSession(seedFeatureFilm())
    replica.importUpdate(update)
    replica.importUpdate(update)
    expect(replica.exportSnapshot()).toEqual(source.exportSnapshot())
  })

  it('undoes a location creation and restores the same stable location ID on redo', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary()
    // Start from a fresh scene with no location so undo truly clears the ref.
    const created = createScene(session, {
      episodeId: 'episode_001',
      afterSceneId: 'scene_001',
      heading: { intExt: 'INT', timeOfDay: '夜', text: '内景. 河畔旧宅 - 夜' },
    })
    expect(created.ok).toBe(true)
    const sceneId = created.ok ? created.value : 'scene_001'

    const locationId = createLocationAndAssignToScene(session, dictionary, {
      sceneId,
      name: '河畔旧宅',
    })
    expect(session.getScene(sceneId)?.locationId).toBe(locationId)
    expect(dictionary.getLocation(locationId)?.name).toBe('河畔旧宅')

    expect(undo(session)).toBe(true)
    // 文档引用回滚；字典不参与 undo，条目保留（孤立实体由应用层清理）
    expect(session.getScene(sceneId)?.locationId).toBeNull()
    expect(dictionary.getLocation(locationId)?.name).toBe('河畔旧宅')

    expect(redo(session)).toBe(true)
    expect(session.getScene(sceneId)?.locationId).toBe(locationId)
  })

  it('converges two replicas after importing updates in reverse order', () => {
    const a = createWorkspaceSession(seedFeatureFilm())
    const b = createWorkspaceSession(seedFeatureFilm())
    const dictionaryA = createMemoryEntityDictionary()
    const dictionaryB = createMemoryEntityDictionary()

    createLocationAndAssignToScene(a, dictionaryA, { sceneId: 'scene_001', name: '港口' })
    createLocationAndAssignToScene(b, dictionaryB, { sceneId: 'scene_002', name: '茶馆后门' })

    const aUpdate = a.exportUpdate()
    const bUpdate = b.exportUpdate()

    a.importUpdate(bUpdate)
    b.importUpdate(aUpdate)

    expect(a.exportSnapshot()).toEqual(b.exportSnapshot())
    // Entities are external: each dictionary is independent, references merge via Loro.
    expect(dictionaryA.getLocations().map((item) => item.name)).toContain('港口')
    expect(dictionaryB.getLocations().map((item) => item.name)).toContain('茶馆后门')
  })
})
