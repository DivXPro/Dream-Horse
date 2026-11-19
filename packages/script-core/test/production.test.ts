import { describe, expect, it } from 'vitest'
import {
  createDramaSession,
  exportDramaSnapshot,
  seedFeatureFilm,
} from '../src/index.js'
import type { DramaSnapshot } from '../src/index.js'

describe('drama production (制片)', () => {
  it('scene production starts empty and patches merge', () => {
    const session = createDramaSession(seedFeatureFilm())
    expect(session.getSceneProduction('scene_001')).toEqual({ sceneId: 'scene_001' })

    session.patchSceneProduction('scene_001', { videoSelectedAssetId: 'asset_v_1' })
    session.patchSceneProduction('scene_001', {
      nodePositions: { character: { x: 10, y: 20 } },
    })
    expect(session.getSceneProduction('scene_001')).toEqual({
      sceneId: 'scene_001',
      videoSelectedAssetId: 'asset_v_1',
      nodePositions: { character: { x: 10, y: 20 } },
    })
  })

  it('migrates the selected video and removes deprecated production fields', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.patchSceneProduction('scene_001', { nodePositions: { character: { x: 10, y: 20 } } })

    const snapshot = exportDramaSnapshot(session)
    const legacy = {
      ...snapshot,
      production: {
        ...snapshot.production,
        scene_001: {
          ...snapshot.production?.['scene_001'],
          sceneId: 'scene_001',
          storyboardAssetId: 'asset_sb_1',
          excludedFromProduction: true,
          videoSelectedAssetId: 'asset_v_2',
          continuity: 'lastFrame',
          keyframeMode: 'manual',
        },
      },
    } as unknown as DramaSnapshot

    const reloaded = createDramaSession(legacy)
    // 加载迁移:选中成片带到按场合成的那一卷,其余报废字段全部清除。
    const cleaned = reloaded.getSceneProduction('scene_001')
    expect(cleaned.videoSelectedAssetId).toBeUndefined()
    expect(cleaned.continuity).toBeUndefined()
    expect(cleaned.keyframeMode).toBeUndefined()
    expect(cleaned.nodePositions).toEqual({ character: { x: 10, y: 20 } })
    const roll = reloaded.getProductionRollsByScene('scene_001')[0]!
    expect(roll.videoSelectedAssetId).toBe('asset_v_2')
    expect(roll).not.toHaveProperty('continuity')
    expect(roll).not.toHaveProperty('keyframeMode')
    const exported = exportDramaSnapshot(reloaded).production?.['scene_001']
    expect(exported).not.toHaveProperty('storyboardAssetId')
    expect(exported).not.toHaveProperty('excludedFromProduction')
    expect(exported).not.toHaveProperty('videoSelectedAssetId')
    // An untouched scene stays implicit (no record).
    expect(exportDramaSnapshot(reloaded).production?.['scene_003']).toBeUndefined()
    expect(reloaded.getSceneProduction('scene_003')).toEqual({ sceneId: 'scene_003' })
  })

  it('normalizes legacy location node ids in scene-level canvas positions', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.patchSceneProduction('scene_001', {
      nodePositions: { 'location:location_legacy': { x: 10, y: 20 } },
    })

    expect(session.getSceneProduction('scene_001').nodePositions).toEqual({
      'set:location_legacy': { x: 10, y: 20 },
    })
    expect(exportDramaSnapshot(session).production?.['scene_001']?.nodePositions).toEqual({
      'set:location_legacy': { x: 10, y: 20 },
    })
  })

  it('production settings default to a 15s budget and persist overrides', () => {
    const session = createDramaSession(seedFeatureFilm())
    expect(session.getProductionSettings()).toEqual({ budgetSec: 15 })

    session.setProductionSettings({
      artStyle: '黑色电影',
      resolution: '1080p',
      productionLevel: 'ultra',
      budgetSec: 12,
    })
    expect(session.getProductionSettings()).toEqual({
      artStyle: '黑色电影',
      resolution: '1080p',
      productionLevel: 'ultra',
      budgetSec: 12,
    })

    const reloaded = createDramaSession(exportDramaSnapshot(session))
    expect(reloaded.getProductionSettings().productionLevel).toBe('ultra')
  })

  it('production settings round-trip an optional aspectRatio', () => {
    const session = createDramaSession(seedFeatureFilm())
    expect(session.getProductionSettings().aspectRatio).toBeUndefined()

    session.setProductionSettings({ budgetSec: 15, aspectRatio: '9:16' })
    expect(session.getProductionSettings().aspectRatio).toBe('9:16')

    const reloaded = createDramaSession(exportDramaSnapshot(session))
    expect(reloaded.getProductionSettings().aspectRatio).toBe('9:16')
  })
})
