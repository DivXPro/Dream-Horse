import { describe, expect, it, vi } from 'vitest'
import type { ProductionImageNode, ProductionRoll } from '@dreamloom/script-core'
import { patchProductionImageNode, productionImageReferences } from './image-nodes.js'

const imageNode = (
  id: string,
  over: Partial<ProductionImageNode> = {},
): ProductionImageNode => ({
  id: id as ProductionImageNode['id'],
  prompt: '',
  createdAt: 10,
  updatedAt: 20,
  ...over,
})

const roll = (imageNodes: ProductionImageNode[]): ProductionRoll => ({
  id: 'roll_1' as ProductionRoll['id'],
  episodeId: 'episode_1' as ProductionRoll['episodeId'],
  sceneId: 'scene_1' as ProductionRoll['sceneId'],
  order: 1,
  createdAt: 1,
  imageNodes,
})

describe('patchProductionImageNode', () => {
  it('returns null for a missing node or a stale operation token', () => {
    const current = roll([imageNode('pimage_1', { operationId: 'op_current' })])
    expect(patchProductionImageNode(current, 'pimage_missing' as ProductionImageNode['id'], {})).toBeNull()
    expect(patchProductionImageNode(current, 'pimage_1' as ProductionImageNode['id'], {}, 'op_stale')).toBeNull()
  })

  it('patches only the target and advances its version monotonically', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10)
    try {
      const current = roll([
        imageNode('pimage_1', { prompt: '旧提示词', imageAssetId: 'asset_old', updatedAt: 20, operationId: 'op_1' }),
        imageNode('pimage_2', { prompt: '保留', updatedAt: 30, operationId: 'op_2' }),
      ])
      const next = patchProductionImageNode(
        current,
        'pimage_1' as ProductionImageNode['id'],
        { prompt: '新提示词' },
        'op_1',
      )
      expect(next?.imageNodes).toEqual([
        expect.objectContaining({
          id: 'pimage_1', prompt: '新提示词', imageAssetId: 'asset_old', updatedAt: 21,
          operationId: expect.any(String),
        }),
        imageNode('pimage_2', { prompt: '保留', updatedAt: 30, operationId: 'op_2' }),
      ])
      expect(next?.imageNodes?.[0]?.operationId).not.toBe('op_1')
      expect(current.imageNodes?.[0]?.prompt).toBe('旧提示词')
    } finally {
      vi.useRealTimers()
    }
  })

  it('issues unique operation tokens at the same timestamp and rejects the losing result', () => {
    vi.useFakeTimers()
    vi.setSystemTime(100)
    try {
      const base = roll([imageNode('pimage_1', { updatedAt: 20 })])
      const nodeId = 'pimage_1' as ProductionImageNode['id']
      const operationA = patchProductionImageNode(base, nodeId, {})
      const operationB = patchProductionImageNode(base, nodeId, {})
      const tokenA = operationA?.imageNodes?.[0]?.operationId
      const tokenB = operationB?.imageNodes?.[0]?.operationId
      expect(operationA?.imageNodes?.[0]?.updatedAt).toBe(100)
      expect(operationB?.imageNodes?.[0]?.updatedAt).toBe(100)
      expect(tokenA).toBeDefined()
      expect(tokenB).toBeDefined()
      expect(tokenA).not.toBe(tokenB)

      const current = roll([operationB!.imageNodes![0]!])
      expect(
        patchProductionImageNode(current, nodeId, { imageAssetId: 'asset_stale' }, tokenA),
      ).toBeNull()
      expect(
        patchProductionImageNode(current, nodeId, { imageAssetId: 'asset_current' }, tokenB)
          ?.imageNodes?.[0]?.imageAssetId,
      ).toBe('asset_current')
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses an empty patch to touch the version at operation start', () => {
    vi.useFakeTimers()
    vi.setSystemTime(100)
    try {
      const next = patchProductionImageNode(
        roll([imageNode('pimage_1', { updatedAt: 20 })]),
        'pimage_1' as ProductionImageNode['id'],
        {},
      )
      expect(next?.imageNodes?.[0]?.updatedAt).toBe(100)
      expect(next?.imageNodes?.[0]?.operationId).toBeDefined()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('productionImageReferences', () => {
  it('sorts stably, omits empty images, and numbers labels before filtering', () => {
    const current = roll([
      imageNode('pimage_3', { createdAt: 20, imageAssetId: 'asset_3' }),
      imageNode('pimage_1', { createdAt: 10 }),
      imageNode('pimage_2', { createdAt: 10, imageAssetId: 'asset_2' }),
    ])
    expect(productionImageReferences(current)).toEqual([
      { assetId: 'asset_2', label: { key: 'production.imageDefaultName', params: { index: 2 } } },
      { assetId: 'asset_3', label: { key: 'production.imageDefaultName', params: { index: 3 } } },
    ])
  })

  it('uses custom names in reference labels and keeps legacy numbered fallbacks', () => {
    const current = roll([
      imageNode('pimage_1', { createdAt: 10, imageAssetId: 'asset_1', name: ' 红色雨伞 ' }),
      imageNode('pimage_2', { createdAt: 20, imageAssetId: 'asset_2' }),
    ])
    expect(productionImageReferences(current)).toEqual([
      { assetId: 'asset_1', label: { key: 'production.imageName', params: { name: '红色雨伞' } } },
      { assetId: 'asset_2', label: { key: 'production.imageDefaultName', params: { index: 2 } } },
    ])
  })
})
