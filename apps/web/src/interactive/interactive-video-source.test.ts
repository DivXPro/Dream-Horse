import { describe, expect, test } from 'vitest'
import type { ProductionRoll } from '@dreamloom/script-core'
import { productionRollVideoAssetId, sceneVideoAssetId } from './interactive-video-source.js'

function roll(id: string, order: number, patch: Partial<ProductionRoll> = {}): ProductionRoll {
  return {
    id,
    episodeId: 'episode',
    sceneId: 'scene',
    order,
    createdAt: order,
    ...patch,
  } as ProductionRoll
}

describe('interactive video source', () => {
  test('uses the selected take before fallback versions', () => {
    expect(productionRollVideoAssetId(roll('first', 0, {
      videoSelectedAssetId: 'selected',
      videoNodes: [
        { id: 'a', name: 'A', assetId: 'older', createdAt: 1 },
        { id: 'b', name: 'B', assetId: 'newer', createdAt: 2 },
      ],
    }))).toBe('selected')
    expect(productionRollVideoAssetId(roll('first', 0, {
      videoNodes: [
        { id: 'a', name: 'A', assetId: 'older', createdAt: 1 },
        { id: 'b', name: 'B', assetId: 'newer', createdAt: 2 },
      ],
    }))).toBe('newer')
  })

  test('does not skip a missing earlier roll during playback', () => {
    expect(sceneVideoAssetId([
      roll('first', 0),
      roll('second', 1, { videoSelectedAssetId: 'later' }),
    ])).toBeUndefined()
  })
})
