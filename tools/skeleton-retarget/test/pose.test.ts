import { expect, it } from 'vitest'
import { retargetPose } from '../src/index'
import type { Skeleton, Transform } from '../src/index'

const identity: Transform = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }
const half = Math.SQRT1_2

it('transfers world-space rotation relative to different rest axes', () => {
  const source: Skeleton = { joints: [{ id: 's', name: 's', parentId: null, rest: identity }] }
  const target: Skeleton = { joints: [{ id: 't', name: 't', parentId: null, rest: {
    ...identity, rotation: [0, 0, half, half],
  } }] }
  const result = retargetPose(source, target, [{ semantic: 'hips', sourceId: 's', targetId: 't' }], {
    s: { ...identity, rotation: [half, 0, 0, half] },
  })
  expect(result.t!.rotation).toEqual(expect.arrayContaining([
    expect.closeTo(0.5), expect.closeTo(-0.5), expect.closeTo(0.5), expect.closeTo(0.5),
  ]))
})

it('keeps unmapped joints at rest and rejects missing pose joints', () => {
  const source: Skeleton = { joints: [{ id: 's', name: 's', parentId: null, rest: identity }] }
  const target: Skeleton = { joints: [
    { id: 't', name: 't', parentId: null, rest: identity },
    { id: 'u', name: 'u', parentId: 't', rest: identity },
  ] }
  expect(retargetPose(source, target, [{ semantic: 'hips', sourceId: 's', targetId: 't' }], { s: identity }).u).toEqual(identity)
  expect(() => retargetPose(source, target, [{ semantic: 'hips', sourceId: 's', targetId: 't' }], {})).toThrow('Missing pose joint: s')
})

it('rejects invalid pose rotations and does not silently use them', () => {
  const source: Skeleton = { joints: [{ id: 's', name: 's', parentId: null, rest: identity }] }
  const target: Skeleton = { joints: [{ id: 't', name: 't', parentId: null, rest: identity }] }
  expect(() => retargetPose(source, target, [{ semantic: 'hips', sourceId: 's', targetId: 't' }], {
    s: { ...identity, rotation: [0, 0, 0, 0] },
  })).toThrow('Invalid pose transform')
})
