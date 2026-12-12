import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { AnimationClip, AnimationMixer, Bone, QuaternionKeyframeTrack, SkinnedMesh, Skeleton as ThreeSkeleton, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { expect, it } from 'vitest'
import { createMapping, remapSkinWeights, retargetAnimation } from '../../../../tools/skeleton-retarget/src/index'
import { decodeGlb, encodeGlb, gltfSkeleton, readGltfAnimation, writeGltfAnimation } from '../../../../tools/skeleton-retarget/gltf/index'
import { fromThreeAnimation, fromThreeHierarchy, fromThreeSkeleton, replaceThreeSkin, retargetThreeAnimation, toThreeAnimation } from './skeletonRetargetAdapter'

it('converts a Three.js rig and animation without changing the originals', () => {
  const bone = new Bone()
  bone.name = 'mixamorigHips'
  const skeleton = fromThreeSkeleton(new ThreeSkeleton([bone]))
  const clip = new AnimationClip('turn', 1, [new QuaternionKeyframeTrack('mixamorigHips.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 1, 0])])
  const parsed = fromThreeAnimation(clip, skeleton)
  expect(parsed.tracks[0]?.jointId).toBe(bone.uuid)
  expect(toThreeAnimation(parsed, skeleton).tracks[0]?.name).toBe(`${bone.uuid}.quaternion`)
  expect(clip.tracks[0]?.name).toBe('mixamorigHips.quaternion')
})

it.each([
  'Mixamo Basic Locomotion - Walking',
  'Mixamo Action Adventure - Running',
  'Mixamo Basic Locomotion - Jump',
  'Mixamo Gestures Basic - Happy Hand Gesture',
  'Mixamo Basic Locomotion - Left Turn 90',
])('measures real %s poses across Mixamo → UE → Mixamo', async (motionName) => {
  const load = async (path: string) => {
    const bytes = await readFile(resolve(process.cwd(), path))
    return new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
  }
  const [motion, original, intermediate, roundtrip] = await Promise.all([
    load(`node_modules/@dreamerbird/camera-studio/assets/animations/${motionName}.glb`),
    load('public/mannequins/manny-mixamo.glb'),
    load('public/mannequins/manny.glb'),
    load('public/mannequins/manny-mixamo.glb'),
  ])
  const skeletonOf = (root: typeof original.scene) => {
    let skin: SkinnedMesh | undefined
    root.traverse((object) => { if ((object as SkinnedMesh).isSkinnedMesh) skin = object as SkinnedMesh })
    if (!skin) throw new Error('Missing skin')
    return fromThreeSkeleton(skin.skeleton)
  }
  const source = fromThreeHierarchy(motion.scene, 0.01)
  const ue = skeletonOf(intermediate.scene)
  const mixamo = skeletonOf(roundtrip.scene)
  const forwardMapping = createMapping(source, ue, 'mixamo', 'ue5')
  const backwardMapping = createMapping(ue, mixamo, 'ue5', 'mixamo')
  expect([...forwardMapping.diagnostics, ...backwardMapping.diagnostics].filter((item) => item.severity === 'error')).toEqual([])
  const forward = retargetAnimation(source, ue, forwardMapping.pairs,
    fromThreeAnimation(motion.animations[0]!, source, 0.01), { sampleRate: 20, alignRestDirections: true })
  const backward = retargetAnimation(ue, mixamo, backwardMapping.pairs, forward,
    { sampleRate: 20, alignRestDirections: true })
  const originalClip = motion.animations[0]!.clone()
  for (const track of originalClip.tracks) {
    if (track.name.endsWith('.position')) {
      for (let index = 0; index < track.values.length; index++) track.values[index] = track.values[index]! * 0.01
    }
  }
  const mixers = [
    new AnimationMixer(original.scene),
    new AnimationMixer(intermediate.scene),
    new AnimationMixer(roundtrip.scene),
  ]
  mixers[0]!.clipAction(originalClip).play()
  mixers[1]!.clipAction(toThreeAnimation(forward, ue)).play()
  mixers[2]!.clipAction(toThreeAnimation(backward, mixamo)).play()
  const segments = [
    ['mixamorigLeftArm', 'mixamorigLeftForeArm', 'upperarm_l', 'lowerarm_l'],
    ['mixamorigRightArm', 'mixamorigRightForeArm', 'upperarm_r', 'lowerarm_r'],
    ['mixamorigLeftForeArm', 'mixamorigLeftHand', 'lowerarm_l', 'hand_l'],
    ['mixamorigRightForeArm', 'mixamorigRightHand', 'lowerarm_r', 'hand_r'],
    ['mixamorigLeftUpLeg', 'mixamorigLeftLeg', 'thigh_l', 'calf_l'],
    ['mixamorigRightUpLeg', 'mixamorigRightLeg', 'thigh_r', 'calf_r'],
    ['mixamorigLeftLeg', 'mixamorigLeftFoot', 'calf_l', 'foot_l'],
    ['mixamorigRightLeg', 'mixamorigRightFoot', 'calf_r', 'foot_r'],
  ] as const
  const direction = (scene: typeof original.scene, start: string, end: string) =>
    scene.getObjectByName(end)!.getWorldPosition(new Vector3())
      .sub(scene.getObjectByName(start)!.getWorldPosition(new Vector3())).normalize()
  const forwardDots: number[] = []
  const roundtripDots: number[] = []
  for (const fraction of [0.2, 0.5, 0.8]) {
    for (const mixer of mixers) mixer.setTime(originalClip.duration * fraction)
    for (const scene of [original.scene, intermediate.scene, roundtrip.scene]) scene.updateMatrixWorld(true)
    for (const [start, end, ueStart, ueEnd] of segments) {
      const reference = direction(original.scene, start, end)
      forwardDots.push(reference.dot(direction(intermediate.scene, ueStart, ueEnd)))
      roundtripDots.push(reference.dot(direction(roundtrip.scene, start, end)))
    }
  }
  console.log(`${motionName}: forward min=${Math.min(...forwardDots).toFixed(3)} mean=${(forwardDots.reduce((sum, dot) => sum + dot, 0) / forwardDots.length).toFixed(3)}, roundtrip min=${Math.min(...roundtripDots).toFixed(3)} mean=${(roundtripDots.reduce((sum, dot) => sum + dot, 0) / roundtripDots.length).toFixed(3)}`)
  expect(forwardDots.every(Number.isFinite)).toBe(true)
  expect(roundtripDots.every(Number.isFinite)).toBe(true)
  expect(Math.min(...forwardDots)).toBeGreaterThan(0.99)
  expect(Math.min(...roundtripDots)).toBeGreaterThan(0.99)
  expect(forwardDots.reduce((sum, dot) => sum + dot, 0) / forwardDots.length).toBeGreaterThan(0.995)
  expect(roundtripDots.reduce((sum, dot) => sum + dot, 0) / roundtripDots.length).toBeGreaterThan(0.995)
}, 30000)

it('converts a real Mixamo animation onto Manny and Quinn', async () => {
  const motionBytes = await readFile(resolve(process.cwd(), 'node_modules/@dreamerbird/camera-studio/assets/animations/Mixamo Start Walking.glb'))
  const motion = await new GLTFLoader().parseAsync(new Uint8Array(motionBytes).buffer, '')
  const source = fromThreeHierarchy(motion.scene, 0.01)
  const clip = fromThreeAnimation(motion.animations[0]!, source, 0.01)
  const sourceBytes = await readFile(resolve(process.cwd(), 'public/mannequins/manny-mixamo.glb'))
  const sourceModel = await new GLTFLoader().parseAsync(new Uint8Array(sourceBytes).buffer, '')
  const sourceClip = motion.animations[0]!.clone()
  for (const track of sourceClip.tracks) {
    if (track.name.endsWith('.position')) {
      for (let index = 0; index < track.values.length; index++) track.values[index] = track.values[index]! * 0.01
    }
  }
  const sourceMixer = new AnimationMixer(sourceModel.scene)
  sourceMixer.clipAction(sourceClip).play()
  sourceMixer.setTime(0.8)
  sourceModel.scene.updateMatrixWorld(true)
  for (const name of ['manny', 'quinn']) {
    const bytes = await readFile(resolve(process.cwd(), `public/mannequins/${name}.glb`))
    const model = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
    let skin: SkinnedMesh | undefined
    model.scene.traverse((object) => { if ((object as SkinnedMesh).isSkinnedMesh) skin = object as SkinnedMesh })
    if (!skin) throw new Error('Missing skin')
    const target = fromThreeSkeleton(skin.skeleton)
    const mapping = createMapping(source, target, 'mixamo', 'ue5')
    expect(mapping.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([])
    const output = retargetAnimation(source, target, mapping.pairs, clip, { sampleRate: 10, alignRestDirections: true })
    expect(output.tracks.length).toBeGreaterThan(40)
    expect(output.tracks.every((track) => track.values.every((value) => value.every(Number.isFinite)))).toBe(true)
    const converted = toThreeAnimation(output, target)
    expect(converted.duration).toBeCloseTo(clip.duration)
    model.scene.updateMatrixWorld(true)
    skin.skeleton.update()
    const positions = skin.geometry.getAttribute('position')
    const before = Array.from({ length: Math.ceil(positions.count / 211) }, (_, index) => {
      const vertex = index * 211
      return skin!.applyBoneTransform(vertex, new Vector3().fromBufferAttribute(positions, vertex))
    })
    const mixer = new AnimationMixer(model.scene)
    mixer.clipAction(converted).play()
    mixer.setTime(0.8)
    model.scene.updateMatrixWorld(true)
    skin.skeleton.update()
    const largestDisplacement = Math.max(...before.map((original, index) => {
      const vertex = index * 211
      return skin!.applyBoneTransform(vertex, new Vector3().fromBufferAttribute(positions, vertex)).distanceTo(original)
    }))
    expect(largestDisplacement).toBeGreaterThan(0.02)
    expect(largestDisplacement).toBeLessThan(5)
    const direction = (scene: typeof model.scene, start: string, end: string) =>
      scene.getObjectByName(end)!.getWorldPosition(new Vector3())
        .sub(scene.getObjectByName(start)!.getWorldPosition(new Vector3())).normalize()
    expect(direction(sourceModel.scene, 'mixamorigLeftArm', 'mixamorigLeftForeArm')
      .dot(direction(model.scene, 'upperarm_l', 'lowerarm_l'))).toBeGreaterThan(0.85)
    expect(direction(sourceModel.scene, 'mixamorigLeftForeArm', 'mixamorigLeftHand')
      .dot(direction(model.scene, 'lowerarm_l', 'hand_l'))).toBeGreaterThan(0.8)
    expect(direction(sourceModel.scene, 'mixamorigLeftUpLeg', 'mixamorigLeftLeg')
      .dot(direction(model.scene, 'thigh_l', 'calf_l'))).toBeGreaterThan(0.8)
    const direct = retargetThreeAnimation(source, target, motion.animations[0]!, {
      sourceProfile: 'mixamo', targetProfile: 'ue5', sourceUnitScale: 0.01, sampleRate: 10, alignRestDirections: true,
    })
    expect(direct.clip.tracks.length).toBeGreaterThan(40)
  }
})

it('writes a playable GLB from real Mixamo animation and Manny assets', async () => {
  const motionBytes = await readFile(resolve(process.cwd(), 'node_modules/@dreamerbird/camera-studio/assets/animations/Mixamo Start Walking.glb'))
  const targetBytes = await readFile(resolve(process.cwd(), 'public/mannequins/manny.glb'))
  const motion = decodeGlb(motionBytes)
  const target = decodeGlb(targetBytes)
  const sourceSkeleton = gltfSkeleton(motion.json, 0.01)
  const targetSkeleton = gltfSkeleton(target.json)
  const mapping = createMapping(sourceSkeleton, targetSkeleton, 'mixamo', 'ue5')
  expect(mapping.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([])
  const animation = readGltfAnimation(motion.json, [motion.binary], 0, 0.01)
  const output = retargetAnimation(sourceSkeleton, targetSkeleton, mapping.pairs, animation, { sampleRate: 10, alignRestDirections: true })
  const bytes = encodeGlb(writeGltfAnimation(target, output))
  const loaded = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
  expect(loaded.animations).toHaveLength(1)
  expect(loaded.animations[0]!.tracks.length).toBeGreaterThan(40)
  const mixamoBytes = await readFile(resolve(process.cwd(), 'public/mannequins/manny-mixamo.glb'))
  const mixamoModel = decodeGlb(mixamoBytes)
  const mixamoSkeleton = gltfSkeleton(mixamoModel.json)
  const reverse = createMapping(targetSkeleton, mixamoSkeleton, 'ue5', 'mixamo')
  expect(reverse.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([])
  const reread = decodeGlb(bytes)
  const backward = retargetAnimation(targetSkeleton, mixamoSkeleton, reverse.pairs, readGltfAnimation(reread.json, [reread.binary], 0), { sampleRate: 10 })
  const backwardGlb = encodeGlb(writeGltfAnimation(mixamoModel, backward))
  const rereadModel = await new GLTFLoader().parseAsync(new Uint8Array(backwardGlb).buffer, '')
  expect(rereadModel.animations[0]!.tracks.length).toBeGreaterThan(40)
})

it('maps real Manny and Mixamo skeletons in both directions', async () => {
  const load = async (file: string): Promise<ThreeSkeleton> => {
    const bytes = await readFile(resolve(process.cwd(), `public/mannequins/${file}.glb`))
    const gltf = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
    let skin: SkinnedMesh | undefined
    gltf.scene.traverse((object) => { if ((object as SkinnedMesh).isSkinnedMesh) skin = object as SkinnedMesh })
    if (!skin) throw new Error('Missing skin')
    return skin.skeleton
  }
  const ue = fromThreeSkeleton(await load('manny'))
  const mixamo = fromThreeSkeleton(await load('manny-mixamo'))
  for (const [source, target, sourceProfile, targetProfile] of [
    [mixamo, ue, 'mixamo', 'ue5'], [ue, mixamo, 'ue5', 'mixamo'],
  ] as const) {
    const mapping = createMapping(source, target, sourceProfile, targetProfile)
    expect(mapping.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([])
    const root = mapping.pairs.find((pair) => pair.semantic === 'hips')!
    const rest = source.joints.find((joint) => joint.id === root.sourceId)!.rest
    const result = retargetAnimation(source, target, mapping.pairs, {
      name: 'move', duration: 1, tracks: [
        { jointId: root.sourceId, path: 'translation', interpolation: 'LINEAR', times: [0, 1],
          values: [rest.translation, [rest.translation[0] + 0.1, rest.translation[1], rest.translation[2]]] },
      ],
    }, { sampleRate: 2 })
    expect(result.tracks.find((track) => track.jointId === root.targetId && track.path === 'translation')!.values).toHaveLength(3)
  }
})

it('maps real Manny skin influences onto the Mixamo skeleton', async () => {
  const load = async (file: string): Promise<SkinnedMesh> => {
    const bytes = await readFile(resolve(process.cwd(), `public/mannequins/${file}.glb`))
    const model = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
    let skin: SkinnedMesh | undefined
    model.scene.traverse((object) => { if ((object as SkinnedMesh).isSkinnedMesh) skin = object as SkinnedMesh })
    if (!skin) throw new Error('Missing skin')
    return skin
  }
  const ue = await load('manny')
  const mixamo = await load('manny-mixamo')
  const source = fromThreeSkeleton(ue.skeleton)
  const target = fromThreeSkeleton(mixamo.skeleton)
  const mapping = createMapping(source, target, 'ue5', 'mixamo')
  expect(mapping.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([])
  const indices = ue.geometry.getAttribute('skinIndex')
  const weights = ue.geometry.getAttribute('skinWeight')
  const influences = Array.from({ length: indices.count }, (_, vertex) =>
    Array.from({ length: 4 }, (_, slot) => ({
      jointId: ue.skeleton.bones[indices.getComponent(vertex, slot)]!.uuid,
      weight: weights.getComponent(vertex, slot),
    })))
  const result = remapSkinWeights(source, target, mapping.pairs, influences)
  expect(result.vertices).toHaveLength(indices.count)
  expect(result.vertices.every((vertex) => Math.abs(vertex.reduce((sum, item) => sum + item.weight, 0) - 1) < 1e-6)).toBe(true)
  expect(result.diagnostics.some((diagnostic) => diagnostic.code === 'ancestor_fallback')).toBe(true)
})

it.each([
  ['manny', 'manny-mixamo', 'ue5', 'mixamo', 'mixamorigLeftArm'],
  ['manny-mixamo', 'manny', 'mixamo', 'ue5', 'upperarm_l'],
] as const)('rebinds %s to %s with geometry baked into the new bind pose', async (sourceFile, targetFile, sourceProfile, targetProfile, armName) => {
  const load = async (file: string) => {
    const bytes = await readFile(resolve(process.cwd(), `public/mannequins/${file}.glb`))
    return new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
  }
  const [source, target] = await Promise.all([load(sourceFile), load(targetFile)])
  let sourceSkin: SkinnedMesh | undefined
  let targetSkin: SkinnedMesh | undefined
  source.scene.traverse((object) => { if ((object as SkinnedMesh).isSkinnedMesh) sourceSkin = object as SkinnedMesh })
  target.scene.traverse((object) => { if ((object as SkinnedMesh).isSkinnedMesh) targetSkin = object as SkinnedMesh })
  if (!sourceSkin || !targetSkin) throw new Error('Missing skin')
  const result = replaceThreeSkin(source.scene, targetSkin.skeleton, sourceProfile, targetProfile)
  if (sourceProfile === 'ue5') expect(result.diagnostics.some((item) => item.code === 'ancestor_fallback')).toBe(true)
  expect(result.mesh.skeleton.bones.some((bone) => bone.name === armName)).toBe(true)
  expect(sourceSkin.skeleton.bones.some((bone) => bone.name === armName)).toBe(false)
  source.scene.updateMatrixWorld(true)
  result.root.updateMatrixWorld(true)
  sourceSkin.skeleton.update()
  result.mesh.skeleton.update()
  const positions = sourceSkin.geometry.getAttribute('position')
  const bakedPositions = result.mesh.geometry.getAttribute('position')
  let largestBake = 0
  for (let vertex = 0; vertex < positions.count; vertex += 211) {
    const before = new Vector3().fromBufferAttribute(positions, vertex)
    const initial = new Vector3().fromBufferAttribute(bakedPositions, vertex)
    const after = result.mesh.applyBoneTransform(vertex, initial.clone())
    expect(after.distanceTo(initial)).toBeLessThan(0.001)
    largestBake = Math.max(largestBake, initial.distanceTo(before))
  }
  expect(largestBake).toBeGreaterThan(0.02)
  const bindPositions = Array.from({ length: Math.ceil(positions.count / 211) }, (_, index) => {
    const vertex = index * 211
    return result.mesh.applyBoneTransform(vertex, new Vector3().fromBufferAttribute(bakedPositions, vertex))
  })
  const arm = result.mesh.skeleton.bones.find((bone) => bone.name === armName)!
  arm.rotation.z += 0.5
  result.root.updateMatrixWorld(true)
  result.mesh.skeleton.update()
  expect(Math.max(...bindPositions.map((point, index) => {
    const vertex = index * 211
    return result.mesh.applyBoneTransform(vertex, new Vector3().fromBufferAttribute(bakedPositions, vertex)).distanceTo(point)
  }))).toBeGreaterThan(0.02)
  arm.rotation.z -= 0.5
  result.root.updateMatrixWorld(true)
  const binary = await new GLTFExporter().parseAsync(result.root, { binary: true })
  expect(binary).toBeInstanceOf(ArrayBuffer)
  const exported = await new GLTFLoader().parseAsync(binary as ArrayBuffer, '')
  let exportedSkin: SkinnedMesh | undefined
  exported.scene.traverse((object) => { if ((object as SkinnedMesh).isSkinnedMesh) exportedSkin = object as SkinnedMesh })
  expect(exportedSkin?.skeleton.bones.some((bone) => bone.name === armName)).toBe(true)
})
