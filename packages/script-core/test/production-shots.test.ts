import { describe, expect, it } from 'vitest'
import {
  createWorkspaceSession,
  exportWorkspaceSnapshot,
  ProductionShotSchema,
  seedFeatureFilm,
} from '../src/index.js'
import type { ProductionShot, ProductionShotId, SceneId, ShotId } from '../src/index.js'

const makeProductionShot = (
  over: Partial<ProductionShot> & Pick<ProductionShot, 'id' | 'sceneId' | 'order'>,
): ProductionShot => ({
  episodeId: 'episode_001',
  text: '',
  createdAt: 0,
  ...over,
})

describe('workspace production shots', () => {
  it('round-trips production shots through the snapshot', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.upsertProductionShot(
      makeProductionShot({ id: 'pshot_a', sceneId: 'scene_001', order: 0, text: '开场' }),
    )
    session.upsertProductionShot(
      makeProductionShot({ id: 'pshot_b', sceneId: 'scene_001', order: 1 }),
    )

    const snapshot = exportWorkspaceSnapshot(session)
    expect(Object.keys(snapshot.productionShots ?? {}).sort()).toEqual(['pshot_a', 'pshot_b'])

    const reloaded = createWorkspaceSession(snapshot)
    expect(reloaded.getProductionShot('pshot_a' as ProductionShotId)?.text).toBe('开场')
  })

  it('a snapshot without productionShots seeds as an empty map', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    const snapshot = exportWorkspaceSnapshot(session)
    expect(snapshot.productionShots).toBeUndefined()
    const reloaded = createWorkspaceSession(snapshot)
    expect(reloaded.getProductionShotsByScene('scene_001')).toEqual([])
  })

  it('getProductionShotsByScene returns only that scene, sorted by order', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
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
    const session = createWorkspaceSession(seedFeatureFilm())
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

  it('schema accepts optional canvas coordinates, image, duration and sourceShotId', () => {
    const parsed = ProductionShotSchema.parse(
      makeProductionShot({
        id: 'pshot_a',
        sceneId: 'scene_001',
        order: 0,
        canvasX: 10,
        canvasY: 20,
        imageAssetId: 'asset_1',
        durationMs: 3000,
        sourceShotId: 'shot_9' as ShotId,
      }),
    )
    expect(parsed.canvasX).toBe(10)
    expect(parsed.imageAssetId).toBe('asset_1')
    expect(parsed.durationMs).toBe(3000)
    expect(parsed.sourceShotId).toBe('shot_9')
    const bare = ProductionShotSchema.parse(
      makeProductionShot({ id: 'pshot_a', sceneId: 'scene_001', order: 0 }),
    )
    expect(bare.canvasX).toBeUndefined()
    expect(bare.imageAssetId).toBeUndefined()
  })

  it('scene production accepts an optional keyframeMode', () => {
    const session = createWorkspaceSession(seedFeatureFilm())
    session.patchSceneProduction('scene_001' as SceneId, { keyframeMode: 'manual' })
    expect(session.getSceneProduction('scene_001' as SceneId).keyframeMode).toBe('manual')
    // 加载迁移把已下沉字段带到按场合成的那一卷,并从场级记录清除。
    const reloaded = createWorkspaceSession(exportWorkspaceSnapshot(session))
    expect(reloaded.getSceneProduction('scene_001' as SceneId).keyframeMode).toBeUndefined()
    expect(reloaded.getProductionRollsByScene('scene_001' as SceneId)[0]?.keyframeMode).toBe(
      'manual',
    )
  })
})
