import { describe, expect, it } from 'vitest'
import { LoroMap } from 'loro-crdt'
import { createDramaSession, seedFeatureFilm } from '../src/index.js'
import type { ProductionImageNodeId, ProductionRoll, ProductionShot, Shot } from '../src/index.js'

function shot(overrides: Partial<Shot> = {}): Shot {
  return {
    id: 'shot_001',
    episodeId: 'episode_001',
    sceneId: 'scene_002',
    order: 0,
    description: '一只花猫从门缝里探出头来。',
    createdAt: 0,
    ...overrides,
  }
}

function productionRoll(overrides: Partial<ProductionRoll> = {}): ProductionRoll {
  return {
    id: 'proll_001',
    episodeId: 'episode_001',
    sceneId: 'scene_002',
    order: 0,
    createdAt: 0,
    ...overrides,
  }
}

function productionShot(overrides: Partial<ProductionShot> = {}): ProductionShot {
  return {
    id: 'pshot_001',
    episodeId: 'episode_001',
    sceneId: 'scene_002',
    rollId: 'proll_001',
    order: 0,
    text: '花猫探头。',
    createdAt: 0,
    ...overrides,
  }
}

describe('scene data cleanup', () => {
  it('restores an individual scene’s sketch setting from updates and snapshots', () => {
    const seed = seedFeatureFilm()
    const session = createDramaSession(seed)
    const before = session.getVersionBytes()
    expect(session.isSceneStoryboardSketchEnabled('scene_001')).toBe(false)
    session.setSceneStoryboardSketch('scene_001', true)

    const replica = createDramaSession(seed)
    replica.importUpdate(session.exportUpdateFrom(before))
    const restored = createDramaSession(replica.exportSnapshot())
    expect(restored.isSceneStoryboardSketchEnabled('scene_001')).toBe(true)
    expect(restored.isSceneStoryboardSketchEnabled('scene_002')).toBe(false)
    restored.deleteSceneData(['scene_001'])
    expect(restored.isSceneStoryboardSketchEnabled('scene_001')).toBe(false)
  })

  it('removes storyboard and production data for removed scene ids', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertShot(shot())
    session.upsertProductionRoll(productionRoll())
    session.upsertProductionShot(productionShot())

    const removed = session.deleteSceneData(['scene_002'])

    expect(removed).toEqual({ shots: 1, productionShots: 1, productionRolls: 1 })
    expect(session.getShotsByScene('scene_002')).toEqual([])
    expect(session.getProductionShotsByScene('scene_002')).toEqual([])
    expect(session.getProductionRollsByScene('scene_002')).toEqual([])
    expect(session.getEpisodeBlocks('episode_001')).toHaveLength(10)
  })

  it('removes keyed image-node maps together with their rolls', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionRoll(productionRoll({
      imageNodes: [{
        id: 'pimage_001' as ProductionImageNodeId,
        prompt: '参考图',
        createdAt: 1,
        updatedAt: 1,
      }],
    }))

    session.deleteSceneData(['scene_002'])

    const imageNodes = session.getEditorBinding('episode_001').doc
      .getMap('drama')
      .get('productionImageNodes')
    expect(imageNodes).toBeInstanceOf(LoroMap)
    if (imageNodes instanceof LoroMap) {
      expect(imageNodes.get('proll_001')).toBeUndefined()
    }
  })

  it('leaves other scenes untouched', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertShot(shot({ id: 'shot_other', sceneId: 'scene_003' }))
    session.upsertShot(shot())

    session.deleteSceneData(['scene_002'])

    expect(session.getShotsByScene('scene_002')).toEqual([])
    expect(session.getShotsByScene('scene_003')).toHaveLength(1)
  })

  it('is a no-op for empty or unknown scene ids', () => {
    const session = createDramaSession(seedFeatureFilm())
    const before = session.exportSnapshot()

    expect(session.deleteSceneData([])).toEqual({
      shots: 0,
      productionShots: 0,
      productionRolls: 0,
    })
    expect(session.deleteSceneData(['scene_missing'] as never)).toEqual({
      shots: 0,
      productionShots: 0,
      productionRolls: 0,
    })
    expect(session.exportSnapshot()).toEqual(before)
  })
})
