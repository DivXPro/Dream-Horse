import { expect, it } from 'vitest'
import { retargetAnimation, retargetPose } from '../src/index'
import type { Skeleton, Transform } from '../src/index'

const rest: Transform = { translation: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }
const source: Skeleton = { joints: [{ id: 's', name: 'hips', parentId: null, rest }] }
const target: Skeleton = { joints: [{ id: 't', name: 'pelvis', parentId: null, rest }] }
const pairs = [{ semantic: 'hips', sourceId: 's', targetId: 't' }]

it('transfers scaled root displacement and supports in-place motion', () => {
  const pose = { s: { ...rest, translation: [2, 1, 0] as const } }
  expect(retargetPose(source, target, pairs, pose, { rootMotion: 'preserve', translationScale: 2 }).t!.translation).toEqual([4, 1, 0])
  expect(retargetPose(source, target, pairs, pose, { rootMotion: 'in-place' }).t!.translation).toEqual([0, 1, 0])
})

it('samples linear root movement and step rotations without modifying input', () => {
  const clip = { name: 'walk', duration: 1, tracks: [
    { jointId: 's', path: 'translation' as const, interpolation: 'LINEAR' as const, times: [0, 1], values: [[0, 1, 0], [2, 1, 0]] },
    { jointId: 's', path: 'rotation' as const, interpolation: 'STEP' as const, times: [0, 1], values: [[0, 0, 0, 1], [0, 0, 1, 0]] },
  ] }
  const output = retargetAnimation(source, target, pairs, clip, { sampleRate: 2 })
  expect(output.tracks.find((track) => track.path === 'translation')!.values[1]).toEqual([1, 1, 0])
  expect(output.tracks.find((track) => track.path === 'rotation')!.values[1]).toEqual([0, 0, 0, 1])
  expect(clip.tracks[0]!.values[1]).toEqual([2, 1, 0])
})

it('rejects malformed or unsupported tracks explicitly', () => {
  expect(() => retargetAnimation(source, target, pairs, {
    name: 'bad', duration: 1, tracks: [{ jointId: 's', path: 'rotation', interpolation: 'CUBICSPLINE', times: [1, 0], values: [] }],
  }, { sampleRate: 30 })).toThrow()
})
