import { expect, it } from 'vitest'
import { remapSkinWeights } from '../src/index'
import type { Skeleton, Transform } from '../src/index'

const rest: Transform = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }
const source: Skeleton = { joints: [
  { id: 'hips', name: 'hips', parentId: null, rest },
  { id: 'arm', name: 'arm', parentId: 'hips', rest },
  { id: 'twist', name: 'twist', parentId: 'arm', rest },
] }
const target: Skeleton = { joints: [
  { id: 'pelvis', name: 'pelvis', parentId: null, rest },
  { id: 'upperarm', name: 'upperarm', parentId: 'pelvis', rest },
] }
const pairs = [
  { semantic: 'hips', sourceId: 'hips', targetId: 'pelvis' },
  { semantic: 'leftArm', sourceId: 'arm', targetId: 'upperarm' },
]

it('moves unmapped twist influences to their nearest mapped ancestor and merges them', () => {
  const result = remapSkinWeights(source, target, pairs, [
    [{ jointId: 'twist', weight: 0.4 }, { jointId: 'arm', weight: 0.3 }, { jointId: 'hips', weight: 0.3 }],
  ])
  expect(result.vertices[0]).toEqual([{ jointId: 'upperarm', weight: 0.7 }, { jointId: 'pelvis', weight: 0.3 }])
  expect(result.diagnostics).toEqual([expect.objectContaining({ code: 'ancestor_fallback', severity: 'warning' })])
})

it('rejects unweighted vertices and unmapped roots', () => {
  expect(() => remapSkinWeights(source, target, pairs, [[]])).toThrow('Unweighted')
  expect(() => remapSkinWeights(source, target, [], [[{ jointId: 'hips', weight: 1 }]])).toThrow('No mapped ancestor')
})
