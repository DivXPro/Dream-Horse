import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { decodeGlb, readGltfAnimation, writeGltfAnimation } from '../gltf/index'
import { inspectAsset, prepareImport } from '../workflow/index'
import { jointPosition } from '../src/pose'
import type { Skeleton } from '../src'

const models = new URL('../../../apps/web/public/mannequins/', import.meta.url)
const motions = new URL('../../../apps/web/node_modules/@dreamerbird/camera-studio/assets/animations/', import.meta.url)
const load = (name: string, root: URL) => decodeGlb(readFileSync(new URL(name + '.glb', root)))
const options = { sampleRate: 12, sourceUnitScale: 0.01, rootMotion: 'preserve' as const }

function distance(rig: Skeleton, parent: string, child: string) {
  const byId = new Map(rig.joints.map(joint => [joint.id, joint]))
  const point = (name: string) => jointPosition(byId, {}, rig.joints.find(joint => joint.name === name)!.id)
  const start = point(parent), end = point(child)
  return Math.hypot(...end.map((value, index) => value - start[index]!))
}

it('fits the Mixamo rig to the source character and requires review before confirming fallback weights', () => {
  const source = load('quinn', models)
  const sourceRig = inspectAsset(source.json).skeleton
  const session = prepareImport(source, load('manny-mixamo', models), { ...options, sourceUnitScale: 1 })
  expect(session.items[0]!.error).toBeUndefined()
  expect(session.items[0]!.warnings.length).toBeGreaterThan(0)
  expect(() => session.confirm('model')).toThrow(/预览/)
  expect(() => session.previewReady('model')).toThrow(/预览/)
  const output = inspectAsset(decodeGlb(session.preview('model')).json)
  expect(() => session.confirm('model')).toThrow(/预览/)
  session.previewReady('model')
  expect(output.canonical).toBe(true)
  expect(distance(output.skeleton, 'mixamorigLeftUpLeg', 'mixamorigLeftLeg')).toBeCloseTo(distance(sourceRig, 'thigh_l', 'calf_l'), 5)
  expect(session.confirm('model').length).toBeGreaterThan(0)
})

it('identifies bound Manny and Quinn rigs independently of unrelated scene nodes', () => {
  for (const name of ['manny', 'quinn']) {
    const source = load(name, models)
    source.json.nodes!.push({ name: 'pelvis' })
    expect(inspectAsset(source.json).profile).toBe('ue5')
    expect(inspectAsset(load(name + '-mixamo', models).json).canonical).toBe(true)
  }
})

it('locates a wrong forearm parent despite unchanged names and joint count', () => {
  const source = load('manny', models)
  const nodes = source.json.nodes!
  const elbow = nodes.findIndex(node => node.name === 'lowerarm_l')
  const arm = nodes.find(node => node.name === 'upperarm_l')!
  arm.children = arm.children!.filter(child => child !== elbow)
  nodes.find(node => node.name === 'upperarm_r')!.children!.push(elbow)
  expect(inspectAsset(source.json).diagnostics).toContainEqual(expect.objectContaining({
    severity: 'error', code: 'joint_hierarchy', semantic: 'leftForeArm',
  }))
})

it('isolates a broken clip and confirms the exact reviewed output independently of other clips', () => {
  const source = load('Mixamo Start Walking', motions)
  const clip = source.json.animations![0]!
  source.json.animations!.push(structuredClone(clip), { ...clip, channels: [] })
  const session = prepareImport(source, load('quinn-mixamo', models), options)
  expect(session.items.map(item => item.id)).toEqual(['clip-0', 'clip-1', 'clip-2'])
  expect(session.items[2]!.error).toBeTruthy()
  const before = session.preview('clip-0')
  session.previewReady('clip-0')
  const output = decodeGlb(before)
  expect(readGltfAnimation(output.json, [output.binary], 0).duration).toBeGreaterThan(0)
  before.fill(0)
  expect(session.confirm('clip-0')[0]).toBe(0x67)
  session.cancel('clip-1')
  expect(() => session.confirm('clip-1')).toThrow()
  expect(() => session.preview('clip-2')).toThrow()
})

it('reads a posed UE hierarchy against a separate Manny reference and writes a target pose', () => {
  const source = load('manny', models)
  const reference = load('manny', models)
  const hand = source.json.nodes!.find(node => node.name === 'hand_l')!
  hand.rotation = [0, 0, 0, 1]
  delete hand.matrix
  const session = prepareImport(source, load('manny-mixamo', models), { ...options, sourceUnitScale: 1,
    sourceReference: reference, inputKind: 'pose' })
  expect(session.items.map(item => item.kind)).toEqual(['pose'])
  const result = decodeGlb(session.preview('pose'))
  const animation = readGltfAnimation(result.json, [result.binary], 0)
  expect(animation.duration).toBe(0)
  expect(animation.tracks.some(track => result.json.nodes![Number(track.jointId)]?.name === 'mixamorigLeftHand')).toBe(true)
})

it('warns before confirming a centimeter motion imported at meter scale', () => {
  const source = load('Mixamo Start Walking', motions)
  const session = prepareImport(source, load('manny-mixamo', models), { ...options, sourceUnitScale: 1 })
  expect(session.items[0]!.warnings.some(text => text.includes('单位'))).toBe(true)
  expect(() => session.confirm('clip-0')).toThrow(/预览/)
})

it('extracts the first pose of each clip when pose import is selected', () => {
  const source = load('Mixamo Start Walking', motions)
  const session = prepareImport(source, load('manny-mixamo', models), { ...options, inputKind: 'pose' })
  expect(session.items.map(item => item.kind)).toEqual(['pose'])
  const result = decodeGlb(session.preview('clip-0'))
  const pose = readGltfAnimation(result.json, [result.binary], 0)
  expect(pose.duration).toBe(0)
  expect(pose.tracks.every(track => track.times.length === 1)).toBe(true)
})

it('checks the motion units even when the reference is in meters', () => {
  const source = load('Mixamo Start Walking', motions)
  const session = prepareImport(source, load('manny-mixamo', models), { ...options,
    sourceReference: source, referenceUnitScale: 0.01, sourceUnitScale: 1 })
  expect(session.items[0]!.warnings.some(message => message.includes('单位'))).toBe(true)
  expect(() => session.confirm('clip-0')).toThrow(/预览/)
})

it('requires review of skin warnings in every exported clip that contains that model', () => {
  const source = load('quinn', models)
  const hips = source.json.nodes!.findIndex(node => node.name === 'pelvis')
  const animated = writeGltfAnimation(source, { name: 'Quinn', duration: 1, tracks: [{
    jointId: String(hips), path: 'rotation', interpolation: 'LINEAR', times: [0, 1],
    values: [[0, 0, 0, 1], [0, 0, 0, 1]],
  }] })
  const session = prepareImport(animated, load('quinn-mixamo', models), { ...options, sourceUnitScale: 1 })
  expect(session.items.map(item => item.error)).toEqual([undefined, undefined])
  expect(session.items[0]!.warnings.length).toBeGreaterThan(0)
  expect(session.items[1]!.warnings).toEqual(expect.arrayContaining(session.items[0]!.warnings))
  session.cancel('model')
  expect(() => session.confirm('clip-0')).toThrow(/预览/)
})
