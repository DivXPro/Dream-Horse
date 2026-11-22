import { describe, expect, it, vi } from 'vitest'
import type { ProductionImageNode, ProductionRoll } from '@dreamloom/script-core'
import {
  patchProductionImageNode,
  productionImageDefaultName,
  productionImageNextDefaultName,
  productionImageReferences,
  productionImageVersions,
  setProductionImageReferenceNode,
} from './image-nodes.js'
import { setProductionShootReferenceNode } from './shoot-references.js'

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

  it('records every replacement image once and keeps historical versions selectable', () => {
    const nodeId = 'pimage_1' as ProductionImageNode['id']
    const first = patchProductionImageNode(
      roll([imageNode('pimage_1', { imageAssetId: 'asset_1' })]),
      nodeId,
      { imageAssetId: 'asset_2' },
    )
    expect(first?.imageNodes?.[0]?.imageVersionAssetIds).toEqual(['asset_1', 'asset_2'])

    const switched = patchProductionImageNode(first!, nodeId, { imageAssetId: 'asset_1' })
    expect(switched?.imageNodes?.[0]?.imageAssetId).toBe('asset_1')
    expect(switched?.imageNodes?.[0]?.imageVersionAssetIds).toEqual(['asset_1', 'asset_2'])

    const regenerated = patchProductionImageNode(switched!, nodeId, { imageAssetId: 'asset_3' })
    expect(regenerated?.imageNodes?.[0]?.imageVersionAssetIds).toEqual([
      'asset_1',
      'asset_2',
      'asset_3',
    ])
  })
})

describe('productionImageVersions', () => {
  it('deduplicates stored versions and appends legacy current images', () => {
    expect(
      productionImageVersions(
        imageNode('pimage_1', {
          imageAssetId: 'asset_2',
          imageVersionAssetIds: ['asset_1', 'asset_2', 'asset_1'],
        }),
      ),
    ).toEqual(['asset_1', 'asset_2'])
    expect(
      productionImageVersions(imageNode('pimage_1', { imageAssetId: 'asset_legacy' })),
    ).toEqual(['asset_legacy'])
  })
})

describe('setProductionImageReferenceNode', () => {
  it('adds and removes source nodes idempotently', () => {
    const current = roll([imageNode('pimage_1'), imageNode('pimage_2')])
    const connected = setProductionImageReferenceNode(
      current,
      'pimage_2' as ProductionImageNode['id'],
      'image:pimage_1',
      true,
    )
    expect(connected?.imageNodes?.[1]?.referenceNodeIds).toEqual(['image:pimage_1'])
    expect(
      setProductionImageReferenceNode(
        connected!,
        'pimage_2' as ProductionImageNode['id'],
        'image:pimage_1',
        true,
      ),
    ).toBe(connected)

    const disconnected = setProductionImageReferenceNode(
      connected!,
      'pimage_2' as ProductionImageNode['id'],
      'image:pimage_1',
      false,
    )
    expect(disconnected?.imageNodes?.[1]?.referenceNodeIds).toEqual([])
  })
})

describe('setProductionShootReferenceNode', () => {
  it('adds and removes shoot references without mutating the source roll', () => {
    const current = roll([imageNode('pimage_1'), imageNode('pimage_2')])
    const connected = setProductionShootReferenceNode(current, 'image:pimage_1', true)
    expect(connected.shootReferenceNodeIds).toEqual(['image:pimage_1'])
    expect(current.shootReferenceNodeIds).toBeUndefined()
    expect(setProductionShootReferenceNode(connected, 'image:pimage_1', true)).toBe(connected)

    const disconnected = setProductionShootReferenceNode(connected, 'image:pimage_1', false)
    expect(disconnected.shootReferenceNodeIds).toEqual([])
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
      { assetId: 'asset_2', label: { key: 'production.nodes.generateImageName', params: { index: 2 } } },
      { assetId: 'asset_3', label: { key: 'production.nodes.generateImageName', params: { index: 3 } } },
    ])
  })

  it('uses custom names in reference labels and keeps legacy numbered fallbacks', () => {
    const current = roll([
      imageNode('pimage_1', { createdAt: 10, imageAssetId: 'asset_1', name: ' 红色雨伞 ' }),
      imageNode('pimage_2', { createdAt: 20, imageAssetId: 'asset_2' }),
    ])
    expect(productionImageReferences(current)).toEqual([
      { assetId: 'asset_1', label: { key: 'production.imageName', params: { name: '红色雨伞' } } },
      { assetId: 'asset_2', label: { key: 'production.nodes.generateImageName', params: { index: 2 } } },
    ])
  })

  it('limits video references to explicitly connected image nodes', () => {
    const current = roll([
      imageNode('pimage_1', { createdAt: 10, imageAssetId: 'asset_1' }),
      imageNode('pimage_2', { createdAt: 20, imageAssetId: 'asset_2' }),
    ])
    expect(
      productionImageReferences(current, { nodeIds: ['image:pimage_2'] }),
    ).toEqual([
      { assetId: 'asset_2', label: { key: 'production.nodes.generateImageName', params: { index: 2 } } },
    ])
  })
})

describe('production image default names', () => {
  it('numbers each node kind independently and defaults legacy nodes to generated images', () => {
    const current = roll([
      imageNode('pimage_generate_1', { createdAt: 10 }),
      imageNode('pimage_upload_1', { createdAt: 20, kind: 'upload' }),
      imageNode('pimage_generate_2', { createdAt: 30, kind: 'generate' }),
      imageNode('pimage_composite_1', { createdAt: 40, kind: 'composite' }),
    ])
    const nodes = current.imageNodes ?? []

    expect(productionImageDefaultName(nodes, 'pimage_generate_1' as ProductionImageNode['id'])).toEqual({
      key: 'production.nodes.generateImageName',
      params: { index: 1 },
    })
    expect(productionImageDefaultName(nodes, 'pimage_generate_2' as ProductionImageNode['id'])).toEqual({
      key: 'production.nodes.generateImageName',
      params: { index: 2 },
    })
    expect(productionImageDefaultName(nodes, 'pimage_upload_1' as ProductionImageNode['id'])).toEqual({
      key: 'production.nodes.uploadImageName',
      params: { index: 1 },
    })
    expect(productionImageDefaultName(nodes, 'pimage_composite_1' as ProductionImageNode['id'])).toEqual({
      key: 'production.nodes.compositeImageName',
      params: { index: 1 },
    })

    expect(productionImageNextDefaultName(nodes, 'generate')).toEqual({
      key: 'production.nodes.generateImageName',
      params: { index: 3 },
    })
    expect(productionImageNextDefaultName(nodes, 'upload')).toEqual({
      key: 'production.nodes.uploadImageName',
      params: { index: 2 },
    })
    expect(productionImageNextDefaultName(nodes, 'composite')).toEqual({
      key: 'production.nodes.compositeImageName',
      params: { index: 2 },
    })
  })
})
