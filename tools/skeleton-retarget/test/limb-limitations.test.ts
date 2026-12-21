import { expect, it } from 'vitest'
import { createMapping, retargetPose } from '../src/index'
import type { Skeleton, Transform } from '../src/index'

const rest: Transform = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }

it('aligns mapped finger segments to the source reference direction', () => {
  const source: Skeleton = { joints: [
    { id: 's1', name: 's1', parentId: null, rest },
    { id: 's2', name: 's2', parentId: 's1', rest: { ...rest, translation: [0, 1, 0] } },
  ] }
  const target: Skeleton = { joints: [
    { id: 't1', name: 't1', parentId: null, rest },
    { id: 't2', name: 't2', parentId: 't1', rest: { ...rest, translation: [1, 0, 0] } },
  ] }
  const result = retargetPose(source, target, [
    { semantic: 'leftIndex1', sourceId: 's1', targetId: 't1' },
    { semantic: 'leftIndex2', sourceId: 's2', targetId: 't2' },
  ], { s1: rest, s2: source.joints[1]!.rest }, { alignRestDirections: true })
  expect(result.t1!.rotation[2]).toBeCloseTo(Math.SQRT1_2)
  expect(result.t1!.rotation[3]).toBeCloseTo(Math.SQRT1_2)
})

it('rejects zero-length mapped finger segments when alignment is requested', () => {
  const source: Skeleton = { joints: [
    { id: 's1', name: 's1', parentId: null, rest },
    { id: 's2', name: 's2', parentId: 's1', rest },
  ] }
  const target: Skeleton = { joints: [
    { id: 't1', name: 't1', parentId: null, rest },
    { id: 't2', name: 't2', parentId: 't1', rest: { ...rest, translation: [1, 0, 0] } },
  ] }
  expect(() => retargetPose(source, target, [
    { semantic: 'leftIndex1', sourceId: 's1', targetId: 't1' },
    { semantic: 'leftIndex2', sourceId: 's2', targetId: 't2' },
  ], { s1: rest, s2: rest }, { alignRestDirections: true })).toThrow('Cannot align zero-length bones')
})

it('transfers an animated source twist to the mapped hand without distributing target twist', () => {
  const source: Skeleton = { joints: [
    { id: 'arm', name: 'arm', parentId: null, rest },
    { id: 'twist', name: 'twist', parentId: 'arm', rest },
    { id: 'hand', name: 'hand', parentId: 'twist', rest },
  ] }
  const target: Skeleton = { joints: [
    { id: 'arm', name: 'arm', parentId: null, rest },
    { id: 'twist', name: 'twist', parentId: 'arm', rest },
    { id: 'hand', name: 'hand', parentId: 'twist', rest },
  ] }
  const result = retargetPose(source, target, [
    { semantic: 'leftArm', sourceId: 'arm', targetId: 'arm' },
    { semantic: 'leftHand', sourceId: 'hand', targetId: 'hand' },
  ], { arm: rest, twist: { ...rest, rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] }, hand: rest })
  expect(result.twist!.rotation).toEqual(rest.rotation)
  expect(result.hand!.rotation[0]).toBeCloseTo(Math.SQRT1_2)
  expect(result.hand!.rotation[3]).toBeCloseTo(Math.SQRT1_2)
})

it('reports unmatched finger segments, twist bones, and absent foot-contact correction', () => {
  const source: Skeleton = { joints: [
    { id: 'finger', name: 'LeftHandIndex1', parentId: null, rest },
    { id: 'foot', name: 'LeftFoot', parentId: null, rest },
  ] }
  const target: Skeleton = { joints: [
    { id: 'twist', name: 'lowerarm_twist_01_l', parentId: null, rest },
    { id: 'foot', name: 'foot_l', parentId: null, rest },
  ] }
  const diagnostics = createMapping(source, target, 'mixamo', 'ue5').diagnostics
  expect(diagnostics).toEqual(expect.arrayContaining([
    expect.objectContaining({ severity: 'warning', code: 'unmatched_finger', semantic: 'leftIndex1' }),
    expect.objectContaining({ severity: 'warning', code: 'unsupported_twist' }),
    expect.objectContaining({ severity: 'warning', code: 'unsupported_foot_contact' }),
  ]))
})
