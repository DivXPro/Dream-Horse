import { describe, expect, it } from 'vitest'
import {
  productionShotImageState,
  productionShotReferenceFrames,
  productionShotReferenceNodeIds,
  resolveProductionShotImage,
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
