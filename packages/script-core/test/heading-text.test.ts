import { describe, expect, it, vi } from 'vitest'
import { LoroList } from 'loro-crdt'
import {
  createMemoryEntityDictionary,
  createDramaSession,
  createScene,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '../src/index.js'

describe('scene projection heading text', () => {
  it('derives the raw heading text of each scene', () => {
    const session = createDramaSession(seedFeatureFilm())
    const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
    const projection = session.getEpisodeProjection(dictionary, 'episode_001')
    expect(projection.scenes[0]?.headingText).toBe('内景. 旧货码头 - 夜')
    expect(projection.scenes[1]?.headingText).toBe('外景. 茶馆后门 - 日')
    expect(projection.scenes[2]?.headingText).toBe('内景. 旧货码头 - 黄昏')
  })
})

describe('scene display lookup', () => {
  it('reuses scans for scene references in the same document state', () => {
    const session = createDramaSession(seedFeatureFilm())
    const listGet = vi.spyOn(LoroList.prototype, 'get')
    try {
      const first = session.getSceneDisplay('scene_002')
      expect(first?.headingText).toBe('外景. 茶馆后门 - 日')
      expect(session.getSceneDisplay('scene_missing')).toBeUndefined()
      listGet.mockClear()

      if (!first) throw new Error('Expected the scene')
      first.headingText = '调用方修改的标题'
      expect(session.getSceneDisplay('scene_002')?.headingText).toBe('外景. 茶馆后门 - 日')
      expect(session.getSceneDisplay('scene_missing')).toBeUndefined()
      expect(listGet).not.toHaveBeenCalled()
    } finally {
      listGet.mockRestore()
    }
  })

  it('reads changes before a local transaction commits', () => {
    const session = createDramaSession(seedFeatureFilm())
    const scene = session.getSceneDisplay('scene_002')!
    session.transaction(() => {
      session.setBlockText(scene.headingBlockId, '外景. 新码头 - 日')
      expect(session.getSceneDisplay(scene.id)?.headingText).toBe('外景. 新码头 - 日')
      session.setBlockText(scene.headingBlockId, '外景. 新码头 - 夜')
      expect(session.getSceneDisplay(scene.id)?.headingText).toBe('外景. 新码头 - 夜')
    }, 'change heading')
    expect(session.getSceneDisplay(scene.id)?.headingText).toBe('外景. 新码头 - 夜')
  })

  it('updates scene order and lookups after remote inserts and removals', () => {
    const source = createDramaSession(seedFeatureFilm())
    const replica = createDramaSession(seedFeatureFilm())
    expect(replica.getSceneDisplay('scene_002')?.order).toBe(1)

    const created = createScene(source, {
      episodeId: 'episode_001',
      afterSceneId: 'scene_001',
      heading: { intExt: 'EXT', timeOfDay: '夜', text: '外景. 新码头 - 夜' },
    })
    if (!created.ok) throw new Error('Expected a new scene')
    expect(replica.getSceneDisplay(created.value)).toBeUndefined()
    replica.importBatch([source.exportUpdate()])

    expect(replica.getSceneDisplay(created.value)?.headingText).toBe('外景. 新码头 - 夜')
    expect(replica.getSceneDisplay('scene_002')?.order).toBe(2)

    expect(source.undo()).toBe(true)
    replica.importBatch([source.exportUpdate()])

    expect(replica.getSceneDisplay(created.value)).toBeUndefined()
    expect(replica.getSceneDisplay('scene_002')?.order).toBe(1)
  })
})
