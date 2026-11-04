import { describe, expect, it } from 'vitest'
import {
  createDramaSession,
  exportDramaSnapshot,
  seedFeatureFilm,
} from '../src/index.js'

describe('drama production (制片)', () => {
  it('scene production starts empty and patches merge', () => {
    const session = createDramaSession(seedFeatureFilm())
    expect(session.getSceneProduction('scene_001')).toEqual({ sceneId: 'scene_001' })

    session.patchSceneProduction('scene_001', { storyboardAssetId: 'asset_sb_1' })
    session.patchSceneProduction('scene_001', { continuity: 'lastFrame' })
    expect(session.getSceneProduction('scene_001')).toEqual({
      sceneId: 'scene_001',
      storyboardAssetId: 'asset_sb_1',
      continuity: 'lastFrame',
    })
  })

  it('production records round-trip through the snapshot', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.patchSceneProduction('scene_001', {
      storyboardAssetId: 'asset_sb_1',
      videoSelectedAssetId: 'asset_v_2',
      continuity: 'lastFrame',
    })
    session.patchSceneProduction('scene_002', {})

    const snapshot = exportDramaSnapshot(session)
    expect(snapshot.production?.['scene_001']).toMatchObject({
      storyboardAssetId: 'asset_sb_1',
      videoSelectedAssetId: 'asset_v_2',
      continuity: 'lastFrame',
    })

    const reloaded = createDramaSession(snapshot)
    // 加载迁移:已下沉字段从场级记录清除,带到按场合成的那一卷。
    const cleaned = reloaded.getSceneProduction('scene_001')
    expect(cleaned.videoSelectedAssetId).toBeUndefined()
    expect(cleaned.continuity).toBeUndefined()
    expect(cleaned.storyboardAssetId).toBe('asset_sb_1')
    const roll = reloaded.getProductionRollsByScene('scene_001')[0]!
    expect(roll.videoSelectedAssetId).toBe('asset_v_2')
    expect(roll.continuity).toBe('lastFrame')
    // An untouched scene stays implicit (no record).
    expect(snapshot.production?.['scene_003']).toBeUndefined()
    expect(reloaded.getSceneProduction('scene_003')).toEqual({ sceneId: 'scene_003' })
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
