import { describe, expect, it } from 'vitest'
import {
  createDramaSession,
  exportDramaSnapshot,
  ProductionShotSchema,
  seedFeatureFilm,
} from '../src/index.js'
import type {
  DramaSnapshot,
  ProductionShot,
  ProductionShotId,
  SceneId,
  ShotId,
} from '../src/index.js'

const makeProductionShot = (
  over: Partial<ProductionShot> & Pick<ProductionShot, 'id' | 'sceneId' | 'order'>,
): ProductionShot => ({
  episodeId: 'episode_001',
  text: '',
  createdAt: 0,
  ...over,
})

describe('drama production shots', () => {
  it('合并并发的成图更新与截图选择，解除绑定或删除后清除截图', () => {
    const initial = createDramaSession(seedFeatureFilm())
    const shot = makeProductionShot({ id: 'pshot_a', sceneId: 'scene_001', order: 0, imageAssetId: 'rendered' })
    initial.upsertProductionShot(shot)
    const snapshot = exportDramaSnapshot(initial)
    const selecting = createDramaSession(snapshot)
    const rendering = createDramaSession(snapshot)
    const base = selecting.getVersionBytes()
    selecting.setShotStageReference(shot.id, { stageReferenceAssetId: 'still', openingImageSource: 'stage' })
    rendering.upsertProductionShot({ ...shot, imageAssetId: 'new' })
    const choice = selecting.exportUpdateFrom(base)
    selecting.importUpdate(rendering.exportUpdateFrom(base))
    rendering.importUpdate(choice)
    for (const session of [selecting, rendering, createDramaSession(exportDramaSnapshot(rendering))]) {
      expect(session.getProductionShot(shot.id)).toMatchObject({
        stageReferenceAssetId: 'still', openingImageSource: 'stage', imageAssetId: 'new',
      })
      session.setShotStageReference(shot.id, { stageReferenceAssetId: null })
      expect(session.getProductionShot(shot.id)).toEqual({ ...shot, openingImageSource: 'rendered', imageAssetId: 'new' })
      session.setShotStageReference(shot.id, { stageReferenceAssetId: 'another' })
      session.deleteProductionShot(shot.id)
      session.upsertProductionShot(shot)
      expect(session.getProductionShot(shot.id)).toEqual(shot)
    }
  })

  it('round-trips production shots through the snapshot', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionShot(
      makeProductionShot({ id: 'pshot_a', sceneId: 'scene_001', order: 0, text: '开场' }),
    )
    session.upsertProductionShot(
      makeProductionShot({ id: 'pshot_b', sceneId: 'scene_001', order: 1 }),
    )

    const snapshot = exportDramaSnapshot(session)
    expect(Object.keys(snapshot.productionShots ?? {}).sort()).toEqual(['pshot_a', 'pshot_b'])

    const reloaded = createDramaSession(snapshot)
    expect(reloaded.getProductionShot('pshot_a' as ProductionShotId)?.text).toBe('开场')
  })

  it('a snapshot without productionShots seeds as an empty map', () => {
    const session = createDramaSession(seedFeatureFilm())
    const snapshot = exportDramaSnapshot(session)
    expect(snapshot.productionShots).toBeUndefined()
    const reloaded = createDramaSession(snapshot)
    expect(reloaded.getProductionShotsByScene('scene_001')).toEqual([])
  })

  it('getProductionShotsByScene returns only that scene, sorted by order', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionShot(
      makeProductionShot({ id: 'pshot_1', sceneId: 'scene_001', order: 1 }),
    )
    session.upsertProductionShot(
      makeProductionShot({ id: 'pshot_2', sceneId: 'scene_001', order: 0 }),
    )
    session.upsertProductionShot(
      makeProductionShot({ id: 'pshot_3', sceneId: 'scene_002', order: 0 }),
    )
    const shots = session.getProductionShotsByScene('scene_001')
    expect(shots.map((s) => s.id)).toEqual(['pshot_2', 'pshot_1'])
  })

  it('deleteProductionShot removes it and recompacts sibling orders', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.upsertProductionShot(
      makeProductionShot({ id: 'pshot_a', sceneId: 'scene_001', order: 0 }),
    )
    session.upsertProductionShot(
      makeProductionShot({ id: 'pshot_b', sceneId: 'scene_001', order: 1 }),
    )
    session.upsertProductionShot(
      makeProductionShot({ id: 'pshot_c', sceneId: 'scene_001', order: 2 }),
    )
    session.deleteProductionShot('pshot_b' as ProductionShotId)
    expect(session.getProductionShot('pshot_b' as ProductionShotId)).toBeUndefined()
    expect(
      session.getProductionShotsByScene('scene_001').map((s) => ({ id: s.id, order: s.order })),
    ).toEqual([
      { id: 'pshot_a', order: 0 },
      { id: 'pshot_c', order: 1 },
    ])
  })

  it('drops legacy canvas coordinates while keeping image, duration and sourceShotId', () => {
    const parsed = ProductionShotSchema.parse(
      {
        ...makeProductionShot({
          id: 'pshot_a',
          sceneId: 'scene_001',
          order: 0,
          imageAssetId: 'asset_1',
          durationMs: 3000,
          sourceShotId: 'shot_9' as ShotId,
        }),
        id: 'pshot_a',
        canvasX: 10,
        canvasY: 20,
      },
    )
    expect(parsed).not.toHaveProperty('canvasX')
    expect(parsed).not.toHaveProperty('canvasY')
    expect(parsed.imageAssetId).toBe('asset_1')
    expect(parsed.durationMs).toBe(3000)
    expect(parsed.sourceShotId).toBe('shot_9')

    // 旧快照可能绕过 schema 直接进入 seed;加载迁移必须从 Loro 原始值里清除。
    const legacy = {
      ...seedFeatureFilm(),
      productionShots: {
        pshot_a: {
          ...makeProductionShot({ id: 'pshot_a', sceneId: 'scene_001', order: 0 }),
          canvasX: 10,
          canvasY: 20,
        },
      },
    } as unknown as DramaSnapshot
    const reloaded = createDramaSession(legacy)
    expect(reloaded.getProductionShot('pshot_a' as ProductionShotId)).not.toHaveProperty('canvasX')
    expect(exportDramaSnapshot(reloaded).productionShots?.['pshot_a']).not.toHaveProperty('canvasX')
  })

  it('removes the obsolete scene-level keyframeMode without synthesizing a roll', () => {
    const session = createDramaSession(seedFeatureFilm())
    session.patchSceneProduction('scene_001' as SceneId, { keyframeMode: 'manual' })
    expect(session.getSceneProduction('scene_001' as SceneId).keyframeMode).toBe('manual')
    const reloaded = createDramaSession(exportDramaSnapshot(session))
    expect(reloaded.getSceneProduction('scene_001' as SceneId).keyframeMode).toBeUndefined()
    expect(reloaded.getProductionRollsByScene('scene_001' as SceneId)).toEqual([])
  })
})
