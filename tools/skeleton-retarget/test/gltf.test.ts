import { expect, it } from 'vitest'
import { encodeGlb, decodeGlb, gltfSkeleton, readGltfAnimation, writeGltfAnimation } from '../gltf/index'

it('round-trips a GLB skeleton and generated animation without discarding other scene data', () => {
  const original = {
    json: {
      asset: { version: '2.0' }, nodes: [{ name: 'Hips', translation: [0, 1, 0] }],
      scenes: [{ nodes: [0] }], scene: 0, extras: { keep: true }, buffers: [{ byteLength: 0 }],
    },
    binary: new Uint8Array(),
  }
  const skeleton = gltfSkeleton(original.json)
  const written = writeGltfAnimation(original, {
    name: 'walk', duration: 1, tracks: [{
      jointId: '0', path: 'translation', interpolation: 'LINEAR', times: [0, 1],
      values: [[0, 1, 0], [1, 1, 0]],
    }],
  })
  const decoded = decodeGlb(encodeGlb(written))
  const clip = readGltfAnimation(decoded.json, [decoded.binary], 0)
  expect(decoded.json.extras).toEqual({ keep: true })
  expect(skeleton.joints[0]?.rest.translation).toEqual([0, 1, 0])
  expect(clip.tracks[0]?.values).toEqual([[0, 1, 0], [1, 1, 0]])
  expect(original.json).not.toHaveProperty('animations')
})

it('rejects unsupported sparse accessors explicitly', () => {
  expect(() => readGltfAnimation({
    asset: { version: '2.0' }, nodes: [{}], buffers: [{ byteLength: 0 }],
    accessors: [{ componentType: 5126, count: 1, type: 'SCALAR', sparse: {} }],
    animations: [{ samplers: [{ input: 0, output: 0 }], channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }] }],
  }, [new Uint8Array()], 0)).toThrow('sparse')
})
