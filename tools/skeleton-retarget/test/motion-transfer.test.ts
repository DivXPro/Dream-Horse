import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { decodeGlb, encodeGlb, gltfSkeleton, readGltfAnimation, writeGltfAnimation } from '../gltf/index'
import { createMapping, retargetAnimation, type Animation, type AnimationTrack, type Skeleton, type Transform } from '../src/index'
import { parentSpace } from '../src/pose'
import { prepareImport } from '../workflow/index'
import { templateClip, templates } from '../validation/template-motion'

const web = new URL('../../../apps/web/', import.meta.url)
const threeModule = new URL('node_modules/three/build/three.module.js', web)
const { Object3D, Vector3 } = await import(threeModule.href) as typeof import('../../../apps/web/node_modules/@types/three')
const load = (path: string) => decodeGlb(readFileSync(new URL(path, web)))
const motion = load('node_modules/@dreamerbird/camera-studio/assets/animations/Mixamo Start Walking.glb')
const source = gltfSkeleton(motion.json, 0.01)
const clip = readGltfAnimation(motion.json, [motion.binary], 0, 0.01)
const model = load('public/mannequins/quinn.glb')
const quinn = gltfSkeleton(model.json)
const mixamo = gltfSkeleton(load('public/mannequins/quinn-mixamo.glb').json)
const pairs = createMapping(source, quinn, 'mixamo', 'ue5').pairs
const options = { sampleRate: 24, alignRestDirections: true }
const walk = retargetAnimation(source, quinn, pairs, clip, options)

function trackFor(clip: Animation, id: string, path: AnimationTrack['path']) {
  return clip.tracks.find(track => track.jointId === id && track.path === path)!
}

function frameAt(skeleton: Skeleton, animation: Animation, index: number) {
  const pose: Record<string, Transform> = Object.fromEntries(skeleton.joints.map(joint => [joint.id, joint.rest]))
  for (const track of animation.tracks) pose[track.jointId] = { ...pose[track.jointId]!, [track.path]: track.values[index] }
  const nodes = new Map(skeleton.joints.map(joint => {
    const node = new Object3D()
    const transform = pose[joint.id]!
    node.position.fromArray(transform.translation)
    node.quaternion.fromArray(transform.rotation)
    node.scale.fromArray(transform.scale)
    return [joint.id, node] as const
  }))
  for (const joint of skeleton.joints) {
    if (joint.parentId !== null) nodes.get(joint.parentId)!.add(nodes.get(joint.id)!)
  }
  return { nodes, pose }
}

function roundTrip(animation: Animation) {
  const minimal = { json: { asset: { version: '2.0' }, nodes: model.json.nodes!, buffers: [{ byteLength: 0 }] }, binary: new Uint8Array() }
  const glb = decodeGlb(encodeGlb(writeGltfAnimation(minimal, animation)))
  return readGltfAnimation(glb.json, [glb.binary], 0)
}

it.skipIf(!process.env.UE5_TEMPLATE_MOTIONS).each(templates)('aligns both palm normals and longitudinal axes for every frame of $clip', fixture => {
  const model = load('public/mannequins/' + fixture.rig + '.glb')
  const original = templateClip(readFileSync(join(process.env.UE5_TEMPLATE_MOTIONS!, fixture.clip + '.uasset')), fixture, model)
  const input = gltfSkeleton(original.json)
  const motion = readGltfAnimation(original.json, [original.binary], 0)
  const target = gltfSkeleton(load('public/mannequins/' + fixture.rig + '-mixamo.glb').json)
  const mapping = createMapping(input, target, 'ue5', 'mixamo').pairs
  const output = retargetAnimation(input, target, mapping, motion, { sampleRate: 30, alignRestDirections: true })
  const maxima = { longitudinal: 0, normal: 0 }
  for (let i = 0; i < fixture.keys; i++) {
    const sourceFrame = frameAt(input, motion, i), targetFrame = frameAt(target, output, i)
    for (const side of ['left', 'right']) {
      const palm = (frame: typeof sourceFrame, key: 'sourceId' | 'targetId') => {
        const position = (part: string) => {
          const pair = mapping.find(pair => pair.semantic === side + part)!
          return frame.nodes.get(pair[key])!.getWorldPosition(new Vector3())
        }
        const longitudinal = position('Middle1').sub(position('Hand'))
        const normal = longitudinal.clone().cross(position('Pinky1').sub(position('Index1')))
        return { longitudinal, normal }
      }
      const src = palm(sourceFrame, 'sourceId'), dst = palm(targetFrame, 'targetId')
      for (const axis of ['longitudinal', 'normal'] as const) {
        maxima[axis] = Math.max(maxima[axis], src[axis].angleTo(dst[axis]) * 180 / Math.PI)
      }
    }
  }
  expect(maxima.normal).toBeLessThan(0.1)
  expect(maxima.longitudinal).toBeLessThan(0.1)
})

it('uses independent anchors for both feet and releases them after each contact', () => {
  const footContacts = [
    { foot: 'left', start: 0.25, end: 0.95 }, { foot: 'right', start: 0.25, end: 0.5 },
    { foot: 'right', start: 1.25, end: 1.58 },
  ] as const
  const corrected = roundTrip(retargetAnimation(source, quinn, pairs, clip, { ...options, footContacts }))
  for (const { foot, start, end } of footContacts) {
    const id = pairs.find(pair => pair.semantic === foot + 'Foot')!.targetId
    const drift = (animation: Animation) => {
      const points = animation.tracks[0]!.times.flatMap((time, i) => {
        if (time < Math.fround(start) || time > Math.fround(end)) return []
        return [frameAt(quinn, animation, i).nodes.get(id)!.getWorldPosition(new Vector3())]
      })
      return Math.max(...points.map(point => point.distanceTo(points[0]!)))
    }
    expect(drift(walk)).toBeGreaterThan(0.001)
    expect(drift(corrected)).toBeLessThan(1e-5)
  }
  const after = corrected.tracks[0]!.times.indexOf(2)
  for (const track of walk.tracks) {
    const corresponding = trackFor(corrected, track.jointId, track.path)
    expect(corresponding.values[after]).toEqual(track.values[48]!.map(Math.fround))
  }
  expect(() => retargetAnimation(source, quinn, pairs, clip, { ...options, footContacts: [footContacts[0], footContacts[0]] })).toThrow('overlapping')
})

it('exports UE twist tracks and folds their axial rotations back into a single Mixamo limb', () => {
  const distributed = roundTrip(retargetAnimation(source, quinn, pairs, clip, { ...options, twistMode: 'distribute' }))
  const helpers = distributed.tracks.filter(track => /_twist_/.test(quinn.joints[Number(track.jointId)]!.name))
  expect(helpers).toHaveLength(16)
  for (const helper of helpers) {
    const rest = quinn.joints[Number(helper.jointId)]!.rest.rotation
    expect(helper.values.every(q => Math.abs(Math.hypot(...q) - 1) < 1e-5)).toBe(true)
    expect(helper.values.some(q => Math.abs(q.reduce((n, v, i) => n + v * rest[i]!, 0)) < 0.999999)).toBe(true)
  }
  const reverse = createMapping(quinn, mixamo, 'ue5', 'mixamo').pairs
  const plain = retargetAnimation(quinn, mixamo, reverse, distributed, options)
  const folded = retargetAnimation(quinn, mixamo, reverse, distributed, { ...options, twistMode: 'distribute' })
  const arm = reverse.find(pair => pair.semantic === 'leftForeArm')!.targetId
  expect(trackFor(folded, arm, 'rotation').values).not.toEqual(trackFor(plain, arm, 'rotation').values)
  const hand = reverse.find(pair => pair.semantic === 'leftHand')!.targetId
  for (const index of [0, 12, 36]) {
    const before = frameAt(mixamo, plain, index).nodes.get(hand)!, after = frameAt(mixamo, folded, index).nodes.get(hand)!
    expect(before.getWorldPosition(new Vector3()).distanceTo(after.getWorldPosition(new Vector3()))).toBeLessThan(1e-5)
    expect(Math.abs(before.getWorldQuaternion(before.quaternion.clone()).dot(after.getWorldQuaternion(after.quaternion.clone())))).toBeCloseTo(1, 5)
  }
})

it('composes UE root rotation and travel with pelvis movement in world space', () => {
  const root = quinn.joints.find(joint => joint.name === 'root')!
  const pelvis = quinn.joints.find(joint => joint.name === 'pelvis')!
  const travel = trackFor(walk, pelvis.id, 'translation')
  const yaw = { ...travel, jointId: root.id, path: 'rotation' as const,
    values: travel.times.map(t => [0, Math.sin(t / 3), 0, Math.cos(t / 3)]) }
  const ue = { ...walk, tracks: [...walk.tracks.filter(track => track !== travel), yaw,
    { ...travel, values: travel.values.map(v => [v[0]!, v[1]!, pelvis.rest.translation[2]]) },
    { ...travel, jointId: root.id, values: travel.values.map(v => [0, 0, v[2]! - pelvis.rest.translation[2]]) },
  ] }
  const reverse = createMapping(quinn, mixamo, 'ue5', 'mixamo').pairs
  const hips = mixamo.joints.find(joint => joint.id === reverse.find(pair => pair.semantic === 'hips')!.targetId)!
  const complete = retargetAnimation(quinn, mixamo, reverse, ue, { sampleRate: 24, translationScale: 0.75 })
  const horizontal = retargetAnimation(quinn, mixamo, reverse, ue, { sampleRate: 24, rootMotion: 'horizontal-in-place' })
  const fixed = retargetAnimation(quinn, mixamo, reverse, ue, { sampleRate: 24, rootMotion: 'in-place' })
  const joints = new Map(quinn.joints.map(joint => [joint.id, joint]))
  for (const i of [0, 13, 35, 64]) {
    const { nodes, pose } = frameAt(quinn, ue, i)
    const world = nodes.get(pelvis.id)!.getWorldPosition(new Vector3())
    const local = parentSpace(joints, pose, pelvis.parentId, world.toArray())
    for (let k = 0; k < 3; k++) expect(local[k]).toBeCloseTo(pose[pelvis.id]!.translation[k]!, 6)
    const delta = world.sub(new Vector3(...pelvis.rest.translation))
    const moved = frameAt(mixamo, complete, i).nodes.get(hips.id)!.getWorldPosition(new Vector3())
    expect(moved.distanceTo(new Vector3(...hips.rest.translation).addScaledVector(delta, 0.75))).toBeLessThan(1e-5)
    const stationary = trackFor(horizontal, hips.id, 'translation').values[i]!
    expect(stationary[0]).toBeCloseTo(hips.rest.translation[0], 6)
    expect(stationary[1]).toBeCloseTo(hips.rest.translation[1] + delta.y, 6)
    expect(stationary[2]).toBeCloseTo(hips.rest.translation[2], 6)
    expect(trackFor(fixed, hips.id, 'translation').values[i]).toEqual(hips.rest.translation)
  }
})

it('ignores only validated rest scale and non-hips rest translation tracks from a GLB', () => {
  const shin = quinn.joints.find(joint => joint.name === 'calf_l')!
  const redundant = (['scale', 'translation'] as const).map(path => ({
    jointId: shin.id, path, interpolation: 'STEP' as const, times: [0, 1],
    values: [shin.rest[path], shin.rest[path]],
  }))
  const base = roundTrip(walk)
  const native = roundTrip({ ...walk, tracks: [...walk.tracks, ...redundant] })
  const mapping = createMapping(quinn, mixamo, 'ue5', 'mixamo').pairs
  const convert = (animation: Animation) => retargetAnimation(quinn, mixamo, mapping, animation, options)
  expect(convert(native)).toEqual(convert(base))
  for (const track of redundant) {
    const altered = [...track.values[0]!]
    altered[0] += 0.1
    for (const invalid of [
      { ...track, values: [altered, altered] }, { ...track, values: [track.values[0]!, altered] },
      { ...track, times: [1, 0] }, { ...track, values: [[NaN, 0, 0], [NaN, 0, 0]] },
      { ...track, values: [[1, 1], [1, 1]] },
    ]) expect(() => convert({ ...base, tracks: [...base.tracks, invalid] })).toThrow('animation track')
  }
})

it('imports Mixamo Walk In Place with exporter noise and rejects a changed intermediate scale key', () => {
  const asset = load('node_modules/@dreamerbird/camera-studio/assets/animations/Mixamo Walk In Place.glb')
  const target = load('public/mannequins/quinn-mixamo.glb')
  const input = readGltfAnimation(asset.json, [asset.binary], 0)
  const sourceRig = gltfSkeleton(asset.json)
  const arm = sourceRig.joints.find(joint => joint.name === 'mixamorigRightArm')!
  const scale = trackFor(input, arm.id, 'scale')
  const maxError = Math.max(...scale.values.flatMap(key => key.map((value, i) => Math.abs(value - arm.rest.scale[i]!))))
  expect(maxError).toBeGreaterThan(4e-7)
  expect(maxError).toBeLessThan(5e-7)

  const settings = { sourceUnitScale: 1, sampleRate: 30 }
  const imported = prepareImport(asset, target, settings)
  expect(imported.items[0]?.error).toBeUndefined()
  const output = decodeGlb(imported.preview('clip-0'))
  const baked = readGltfAnimation(output.json, [output.binary], 0)
  expect(baked.duration).toBeCloseTo(input.duration, 6)
  expect(baked.tracks.some(track => track.path === 'scale')).toBe(false)
  const targetLeg = gltfSkeleton(output.json).joints.find(joint => joint.name === 'mixamorigLeftLeg')!
  const rotations = trackFor(baked, targetLeg.id, 'rotation').values
  expect(rotations.some(q => Math.abs(q.reduce((sum, value, i) => sum + value * rotations[0]![i]!, 0)) < 0.99)).toBe(true)

  const changed = { ...scale, values: scale.values.map((key, i) => i === 1 ? [key[0]! + 0.001, key[1]!, key[2]!] : key) }
  const modified = writeGltfAnimation({ ...asset, json: { ...asset.json, animations: [] } }, {
    ...input, tracks: input.tracks.map(track => track === scale ? changed : track),
  })
  expect(prepareImport(modified, target, settings).items[0]?.error).toContain(arm.id + ':scale')
})
