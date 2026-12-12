import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { SkinnedMesh, Vector3 } from '../../../apps/web/node_modules/three/build/three.module.js'
import { GLTFLoader } from '../../../apps/web/node_modules/three/examples/jsm/loaders/GLTFLoader.js'
import { decodeGlb, encodeGlb, gltfSkeleton, replaceGltfSkin } from '../gltf/index'
import type { GlbDocument } from '../gltf/index'
import { createMapping } from '../src/index'
import type { Profile } from '../src/index'

function asset(name: string) {
  return decodeGlb(readFileSync(new URL(`../../../apps/web/public/mannequins/${name}.glb`, import.meta.url)))
}

async function loadMesh(document: GlbDocument) {
  const { scene } = await new GLTFLoader().parseAsync(encodeGlb(document).buffer as ArrayBuffer, '')
  scene.updateMatrixWorld(true)
  let mesh: SkinnedMesh | undefined
  scene.traverse(object => { if ((object as SkinnedMesh).isSkinnedMesh) mesh = object as SkinnedMesh })
  if (!mesh) throw new Error('Missing skinned mesh')
  return mesh
}

function convert(source: GlbDocument, target: GlbDocument, from: Profile, to: Profile) {
  const { diagnostics, pairs } = createMapping(gltfSkeleton(source.json), gltfSkeleton(target.json), from, to)
  expect(diagnostics.filter(item => item.severity === 'error')).toEqual([])
  return replaceGltfSkin(source, target, pairs).document
}

it.each(['manny', 'quinn'])('bakes %s between the supplied A and T reference meshes in both directions', async name => {
  const ue = asset(name), mix = asset(name + '-mixamo')
  for (const forward of [true, false]) {
    const [source, target] = forward ? [ue, mix] : [mix, ue]
    const from = forward ? 'ue5' : 'mixamo', to = forward ? 'mixamo' : 'ue5'
    const document = convert(source, target, from, to)
    const output = await loadMesh(document), original = await loadMesh(source), reference = await loadMesh(target)
    expect(output.skeleton.bones.map(b => b.name)).toEqual(reference.skeleton.bones.map(b => b.name))
    const mapping = createMapping(gltfSkeleton(document.json), gltfSkeleton(source.json), to, from)
    expect(mapping.diagnostics.filter(item => item.severity === 'error')).toEqual([])
    const expectedNames = new Set(reference.skeleton.bones.map(b => b.name))
    for (const bone of original.skeleton.bones) {
      if (!expectedNames.has(bone.name)) expect(document.json.nodes!.some(node => node.name === bone.name)).toBe(false)
    }
    const attributes = output.geometry.attributes
    const count = attributes.position!.count
    expect(count).toBe(reference.geometry.attributes.position!.count)
    let originalError = 0, bakedError = 0, maxRestError = 0, maxNormalError = 0
    let leftHandVertex = -1, rightHandVertex = -1, twistWeight = 0
    const point = new Vector3(), other = new Vector3(), groundTruth = new Vector3()
    for (let i = 0; i < count; i++) {
      groundTruth.fromBufferAttribute(reference.geometry.attributes.position!, i)
      originalError += other.fromBufferAttribute(original.geometry.attributes.position!, i).distanceToSquared(groundTruth)
      point.fromBufferAttribute(attributes.position!, i)
      bakedError += point.distanceToSquared(groundTruth)
      maxRestError = Math.max(maxRestError, output.applyBoneTransform(i, other.copy(point)).distanceTo(point))
      maxNormalError = Math.max(maxNormalError, Math.abs(other.fromBufferAttribute(attributes.normal!, i).length() - 1))
      for (let slot = 0; slot < 4; slot++) {
        const bone = output.skeleton.bones[attributes.skinIndex!.getComponent(i, slot)]!.name
        const weight = attributes.skinWeight!.getComponent(i, slot)
        if (/arm_twist/.test(bone)) twistWeight += weight
        if (weight < 0.99) continue
        if (bone === (forward ? 'mixamorigLeftHand' : 'hand_l')) leftHandVertex = i
        if (bone === (forward ? 'mixamorigRightHand' : 'hand_r')) rightHandVertex = i
      }
    }
    expect(bakedError / originalError).toBeLessThan(0.08)
    expect(Math.sqrt(bakedError / count)).toBeLessThan(0.007)
    expect(maxRestError).toBeLessThan(1e-5)
    expect(maxNormalError).toBeLessThan(1e-5)
    if (!forward) expect(twistWeight).toBeGreaterThan(100)
    expect(Math.min(leftHandVertex, rightHandVertex)).toBeGreaterThanOrEqual(0)
    const elbow = output.skeleton.getBoneByName(forward ? 'mixamorigLeftForeArm' : 'lowerarm_l')!
    elbow.rotation.z += 0.6
    elbow.updateWorldMatrix(true, true)
    const displacement = (i: number) => {
      point.fromBufferAttribute(attributes.position!, i)
      return output.applyBoneTransform(i, other.copy(point)).distanceTo(point)
    }
    expect(displacement(leftHandVertex)).toBeGreaterThan(0.05)
    expect(displacement(rightHandVertex)).toBeLessThan(1e-5)
    const restored = convert(document, source, to, from)
    const restoredMapping = createMapping(gltfSkeleton(restored.json), gltfSkeleton(target.json), from, to)
    expect(restoredMapping.diagnostics.filter(item => item.severity === 'error')).toEqual([])
    expect(restored.json.skins).toHaveLength(1)
    const names = restored.json.nodes!.map(node => node.name).filter(Boolean)
    expect(new Set(names).size).toBe(names.length)
  }
}, 15000)

it.each([
  ['quinn-mixamo', 'manny', 'mixamo', 'ue5'],
  ['manny', 'quinn-mixamo', 'ue5', 'mixamo'],
] as const)('uses the supplied target proportions for %s to %s', async (sourceName, targetName, from, to) => {
  const source = asset(sourceName), target = asset(targetName)
  const baseline = await loadMesh(convert(source, target, from, to))
  const factor = 1.25
  const calibrated: GlbDocument = { json: structuredClone(target.json), binary: target.binary }
  const root = gltfSkeleton(calibrated.json).joints.find(joint => joint.parentId === null)!
  calibrated.json.nodes![Number(root.id)]!.scale = [factor, factor, factor]
  const output = await loadMesh(convert(source, calibrated, from, to))
  const p = new Vector3(), q = new Vector3(), skinned = new Vector3()
  let maxError = 0
  for (let i = 0; i < output.geometry.attributes.position!.count; i++) {
    p.fromBufferAttribute(baseline.geometry.attributes.position!, i).multiplyScalar(factor)
    q.fromBufferAttribute(output.geometry.attributes.position!, i)
    maxError = Math.max(maxError, p.distanceTo(q), q.distanceTo(output.applyBoneTransform(i, skinned.copy(q))))
  }
  expect(maxError).toBeLessThan(1e-5)
  for (const bone of baseline.skeleton.bones) {
    bone.getWorldPosition(p).multiplyScalar(factor)
    output.skeleton.getBoneByName(bone.name)!.getWorldPosition(q)
    expect(q.distanceTo(p)).toBeLessThan(1e-5)
  }
})

it('removes the unused original armature from a previously replaced GLB', () => {
  const source = asset('manny-mixamo'), target = asset('quinn')
  const mapping = createMapping(gltfSkeleton(source.json), gltfSkeleton(target.json), 'mixamo', 'ue5')
  const offset = source.json.nodes!.length
  const oldNodes = structuredClone(target.json.nodes!)
  for (const node of oldNodes) {
    if (node.children) node.children = node.children.map(i => i + offset)
    Reflect.deleteProperty(node, 'mesh')
    Reflect.deleteProperty(node, 'skin')
  }
  source.json.nodes!.push(...oldNodes)
  const oldSkin = (target.json.skins as { joints: number[] }[])[0]!
  ;(source.json.skins as { joints: number[] }[]).push({ joints: oldSkin.joints.map(i => i + offset) })
  const scene = (source.json.scenes as { nodes: number[] }[])[0]!
  const oldRoot = (target.json.scenes as { nodes: number[] }[])[0]!.nodes[0]!
  scene.nodes.push(oldRoot + offset)
  const output = replaceGltfSkin(source, target, mapping.pairs).document
  const next = createMapping(gltfSkeleton(output.json), gltfSkeleton(target.json), 'ue5', 'ue5')
  expect(next.diagnostics.filter(item => item.severity === 'error')).toEqual([])
  expect(output.json.skins).toHaveLength(1)
})
