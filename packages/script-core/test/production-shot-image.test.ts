import { describe, expect, it } from 'vitest'
import {
  createDramaSession,
  createProductionShotOpeningImage,
  productionShotImageState,
  productionShotReferenceFrames,
  productionShotReferenceNodeIds,
  resolveProductionShotImage,
  seedFeatureFilm,
} from '../src/index.js'
import type { DramaSession, ProductionImageNode, ProductionShot } from '../src/index.js'

const nodes = [
  { id: 'pimage_open', prompt: '', imageAssetId: 'asset_open', createdAt: 1, updatedAt: 1 },
  { id: 'pimage_end', prompt: '', imageAssetId: 'asset_end', createdAt: 1, updatedAt: 1 },
] as ProductionImageNode[]

function shot(patch: Partial<ProductionShot> = {}): ProductionShot {
  return {
    id: 'pshot_1', episodeId: 'episode_001', sceneId: 'scene_001', order: 0,
    text: '', createdAt: 1, ...patch,
  } as ProductionShot
}

const session = { getShot: () => undefined } as unknown as Pick<DramaSession, 'getShot'>

describe('production shot reference frames', () => {
  it('选择截图只替换起幅节点，保留未生成的首节点之后的所有帧和重复的落幅', () => {
    const drama = createDramaSession(seedFeatureFilm())
    const value = shot({
      openingImageSource: 'stage', stageReferenceAssetId: 'asset_end',
      referenceFrameNodeIds: ['pimage_pending', 'pimage_open', 'pimage_end'],
    })
    expect(productionShotReferenceFrames(value, nodes, drama).map(({ assetId }) => assetId))
      .toEqual(['asset_end', 'asset_open', 'asset_end'])
    expect(productionShotReferenceFrames({ ...value, openingImageSource: 'rendered' }, nodes, drama).map(({ assetId }) => assetId))
      .toEqual(['asset_open', 'asset_end'])
  })

  it('更换旧版镜头成图时保留静态中间帧和落幅', () => {
    const drama = createDramaSession(seedFeatureFilm())
    const value = shot({
      imageAssetId: 'old', referenceFrameAssetIds: ['middle', 'last'],
      openingImageSource: 'stage', stageReferenceAssetId: 'still',
    })
    const replacement = createProductionShotOpeningImage(value, 'new')
    expect(productionShotReferenceFrames(replacement.shot, replacement.nodes, drama).map(({ assetId }) => assetId))
      .toEqual(['still', 'middle', 'last'])
    expect(resolveProductionShotImage(replacement.shot, replacement.nodes, drama).assetId).toBe('new')
  })

  it('keeps the legacy opening and static extra frames without an external wire list', () => {
    const value = shot({ imageAssetId: 'asset_old', referenceFrameAssetIds: ['asset_extra'] })
    expect(productionShotReferenceFrames(value, nodes, session)).toEqual([
      { id: 'asset_old', assetId: 'asset_old' },
      { id: 'asset_extra', assetId: 'asset_extra' },
    ])
    expect(resolveProductionShotImage(value, nodes, session).assetId).toBe('asset_old')
  })

  it('derives order and current images from external nodes only', () => {
    const value = shot({
      imageAssetId: 'asset_stale',
      referenceFrameNodeIds: ['pimage_end', 'pimage_open'],
    })
    expect(productionShotReferenceNodeIds(value)).toEqual(['pimage_end', 'pimage_open'])
    expect(resolveProductionShotImage(value, nodes, session).assetId).toBe('asset_end')
    expect(productionShotImageState({ getProductionRoll: () => ({ imageNodes: nodes }) } as unknown as DramaSession, {
      ...value, rollId: 'proll_1',
    })).toMatchObject({ assetId: 'asset_end', configured: true })
  })

  it('treats an explicit empty wire list as disconnected instead of falling back', () => {
    const value = shot({ imageAssetId: 'asset_stale', referenceFrameNodeIds: [] })
    expect(resolveProductionShotImage(value, nodes, session).assetId).toBeUndefined()
    expect(productionShotImageState({ getProductionRoll: () => ({ imageNodes: nodes }) } as unknown as DramaSession, {
      ...value, rollId: 'proll_1',
    })).toMatchObject({ assetId: undefined, configured: false })
  })
})
