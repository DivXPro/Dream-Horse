import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { decodeGlb, gltfSkeleton, readGltfAnimation } from '../gltf/index'
import { createMapping, retargetAnimation, type Animation, type Skeleton } from '../src/index'
import { inspectAsset } from '../workflow/inspect'
import { bindPose, bindReference } from '../workflow/reference'

const models = new URL('../../../apps/web/public/mannequins/', import.meta.url)
const reference = inspectAsset(decodeGlb(readFileSync(new URL('manny-mixamo.glb', models))).json).skeleton
const pairs = createMapping(reference, reference, 'mixamo', 'mixamo').pairs
const arm = pairs.find(pair => pair.semantic === 'leftArm')!.sourceId
const elbow = pairs.find(pair => pair.semantic === 'leftForeArm')!.sourceId
const otherArm = pairs.find(pair => pair.semantic === 'rightArm')!.sourceId
const unnamedRoot = reference.joints.find(joint => joint.parentId === null)!
const inputId = (id: string) => 'input-' + id
const posed: Skeleton = { joints: reference.joints.map(joint => ({
  ...joint, id: inputId(joint.id), parentId: joint.parentId === null ? null : inputId(joint.parentId),
  name: joint.name.replace(/^mixamorig/, 'actor:mixamorig:'),
  rest: { ...joint.rest, rotation: joint.id === elbow ? [0, 0, 0, 1] : joint.rest.rotation,
    translation: joint.parentId === null ? [1, 2, 3] : joint.rest.translation },
})).reverse() }
const elbowInput = posed.joints.find(j => j.id === inputId(elbow))!

function clip(...ids: string[]): Animation {
  return { name: 'pose', duration: 0, tracks: ids.map(jointId => ({
    jointId, path: 'rotation', interpolation: 'LINEAR', times: [0], values: [[0, 0, 0, 1]],
  })) }
}

it('binds a namespaced static pose and its unnamed ancestor by hierarchy across different node IDs', () => {
  const { pose, diagnostics } = bindPose(posed, reference, pairs)
  expect(diagnostics).toEqual([])
  expect(pose[elbow]!.rotation).toEqual([0, 0, 0, 1])
  expect(pose[unnamedRoot.id]!.translation).toEqual([1, 2, 3])
  expect(bindReference(clip(inputId(unnamedRoot.id), inputId(elbow)), posed, reference).tracks.map(t => t.jointId))
    .toEqual([unnamedRoot.id, elbow])
})

it('binds distinct unnamed arm ancestors from their named descendants independently of sibling order', () => {
  const strip = (skeleton: Skeleton, names: string[]) => ({ joints: skeleton.joints.map(joint =>
    names.includes(joint.id) ? { ...joint, name: '' } : joint) })
  const src = strip(posed, [inputId(arm), inputId(otherArm)])
  const rig = strip(reference, [arm, otherArm])
  expect(bindPose(src, rig, pairs).diagnostics).toEqual([])
  expect(bindReference(clip(inputId(arm), inputId(otherArm)), src, rig).tracks.map(t => t.jointId)).toEqual([arm, otherArm])
})

it.each([
  ['ambiguous_joint', { joints: [...posed.joints, { ...elbowInput, id: 'duplicate' }] }],
  ['ambiguous_joint', { joints: [...posed.joints, { ...elbowInput, name: 'other:LeftForeArm', id: 'alias' }] }],
  ['missing_joint', { joints: posed.joints.map(j => j === elbowInput ? { ...j, name: 'unrelated' } : j) }],
  ['joint_hierarchy', { joints: posed.joints.map(j => j === elbowInput ? { ...j, parentId: inputId(otherArm) } : j) }],
  ['joint_hierarchy', { joints: posed.joints.map(j => j === elbowInput ? { ...j, parentId: null } : j) }],
  ['missing_parent', { joints: posed.joints.map(j => j === elbowInput ? { ...j, parentId: 'absent' } : j) }],
] as const)('reports %s and returns no partial static pose', (code, input) => {
  const result = bindPose(input, reference, pairs)
  expect(result.diagnostics).toContainEqual(expect.objectContaining({ severity: 'error', code }))
  expect(Object.keys(result.pose)).toEqual([])
})

it('prefers the exact name over a distinct namespaced alias', () => {
  const exact = { ...elbowInput, name: 'mixamorigLeftForeArm', id: 'exact', rest: { ...elbowInput.rest, translation: [1, 0, 0] as const } }
  const input = { joints: [...posed.joints.map(j => j.parentId === elbowInput.id ? { ...j, parentId: exact.id } : j), exact] }
  const { diagnostics, pose } = bindPose(input, reference, pairs)
  expect(diagnostics).toEqual([])
  expect(pose[elbow]!.translation).toEqual([1, 0, 0])
  expect(bindReference(clip(exact.id), input, reference).tracks[0]!.jointId).toBe(elbow)
})

it('binds flat named animation channels and rejects a conflicting parent actually present in the clip skeleton', () => {
  const input = gltfSkeleton({ asset: { version: '2.0' }, nodes: [{ name: 'mixamorig:RightArm' }, { name: 'mixamorig:LeftForeArm' }] })
  const raw = clip('1', '0')
  expect(bindReference(raw, input, reference).tracks.map(t => t.jointId)).toEqual([elbow, otherArm])
  const wrong = { joints: input.joints.map(j => j.id === '1' ? { ...j, parentId: '0' } : j) }
  expect(() => bindReference(raw, wrong, reference)).toThrow(/父链/)
  expect(() => bindReference(clip('missing'), input, reference)).toThrow(/ID/)
  expect(() => bindReference(raw, input, { joints: [...reference.joints, { ...reference.joints.find(j => j.id === elbow)!, id: 'alias' }] })).toThrow(/唯一/)
})

it('reports malformed transforms and propagates unexpected errors while reading a skeleton', () => {
  const broken = { joints: posed.joints.map(j => j === elbowInput ? { ...j, rest: { ...j.rest, rotation: [0, 0, 0, 0] as const } } : j) }
  expect(bindPose(broken, reference, pairs).diagnostics).toContainEqual(expect.objectContaining({ severity: 'error', code: 'invalid_transform' }))
  expect(() => bindReference(clip(elbowInput.id), broken, reference)).toThrow(/transform/)
  const malformed = JSON.parse('{"joints":[{"id":"bad","name":null,"rest":null}]}')
  expect(() => bindPose(malformed, reference, pairs)).toThrow()
  expect(() => bindReference(clip('bad'), malformed, reference)).toThrow()
})

it('rebinds and retargets the real Mixamo walking channels to an independently indexed Manny rig', () => {
  const motion = new URL('../../../apps/web/node_modules/@dreamerbird/camera-studio/assets/animations/Mixamo Start Walking.glb', import.meta.url)
  const document = decodeGlb(readFileSync(motion))
  const input = gltfSkeleton(document.json, 0.01)
  const raw = readGltfAnimation(document.json, [document.binary], 0, 0.01)
  const rebound = bindReference(raw, input, reference)
  expect(rebound.tracks.map(track => track.jointId)).not.toEqual(raw.tracks.map(track => track.jointId))
  const result = retargetAnimation(reference, reference, pairs, rebound, { sampleRate: 12 })
  expect(result.duration).toBe(raw.duration)
  expect(result.tracks.find(t => t.jointId === elbow && t.path === 'rotation')!.times.length).toBeGreaterThan(1)
})
