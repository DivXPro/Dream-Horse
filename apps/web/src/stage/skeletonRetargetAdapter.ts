import {
  AnimationClip, Bone, Float32BufferAttribute, InterpolateDiscrete, InterpolateLinear, Matrix3, Matrix4, Object3D,
  QuaternionKeyframeTrack, Skeleton as ThreeSkeletonClass, Uint16BufferAttribute, Vector3, VectorKeyframeTrack,
} from 'three'
import { clone as cloneSkinnedScene } from 'three/examples/jsm/utils/SkeletonUtils.js'
import type { Skeleton as ThreeSkeleton, SkinnedMesh } from 'three'
import { createMapping, remapSkinWeights, retargetAnimation, retargetPose } from '../../../../tools/skeleton-retarget/src/index'
import type { Animation, AnimationOptions, AnimationTrack, Diagnostic, Profile, Skeleton, Transform } from '../../../../tools/skeleton-retarget/src/index'

export function fromThreeSkeleton(skeleton: ThreeSkeleton): Skeleton {
  const objects = new Map<string, Object3D>()
  for (const bone of skeleton.bones) {
    let current: Object3D | null = bone
    while (current) {
      objects.set(current.uuid, current)
      current = current.parent
    }
  }
  return { joints: [...objects.values()].map((object) => ({
    id: object.uuid, name: object.name, parentId: object.parent?.uuid ?? null,
    rest: {
      translation: [object.position.x, object.position.y, object.position.z],
      rotation: [object.quaternion.x, object.quaternion.y, object.quaternion.z, object.quaternion.w],
      scale: [object.scale.x, object.scale.y, object.scale.z],
    },
  })) }
}

export function fromThreeHierarchy(root: Object3D, unitScale = 1): Skeleton {
  if (!Number.isFinite(unitScale) || unitScale <= 0) throw new Error('Invalid unit scale')
  const joints: Skeleton['joints'][number][] = []
  root.traverse((object) => {
    joints.push({
      id: object.uuid, name: object.name, parentId: object === root ? null : object.parent?.uuid ?? null,
      rest: {
        translation: [object.position.x * unitScale, object.position.y * unitScale, object.position.z * unitScale],
        rotation: [object.quaternion.x, object.quaternion.y, object.quaternion.z, object.quaternion.w],
        scale: [object.scale.x, object.scale.y, object.scale.z],
      },
    })
  })
  return { joints }
}

export function fromThreeAnimation(clip: AnimationClip, skeleton: Skeleton, unitScale = 1): Animation {
  if (!Number.isFinite(unitScale) || unitScale <= 0) throw new Error('Invalid unit scale')
  const tracks: AnimationTrack[] = clip.tracks.map((track) => {
    const match = /^(.*)\.(quaternion|position|scale)$/.exec(track.name)
    if (!match) throw new Error(`Unsupported Three.js track: ${track.name}`)
    const matches = skeleton.joints.filter((joint) => joint.name === match[1] || joint.id === match[1])
    if (matches.length !== 1) throw new Error(`Missing or ambiguous track joint: ${track.name}`)
    const path = match[2] === 'quaternion' ? 'rotation' : match[2] === 'position' ? 'translation' : 'scale'
    const size = path === 'rotation' ? 4 : 3
    const interpolation = track.getInterpolation()
    if (interpolation !== InterpolateLinear && interpolation !== InterpolateDiscrete) throw new Error(`Unsupported interpolation: ${track.name}`)
    if (track.values.length !== track.times.length * size) throw new Error(`Invalid track: ${track.name}`)
    return {
      jointId: matches[0]!.id, path, interpolation: interpolation === InterpolateDiscrete ? 'STEP' : 'LINEAR',
      times: Array.from(track.times),
      values: Array.from(track.times, (_, index) => Array.from(track.values.slice(index * size, (index + 1) * size),
        (value) => path === 'translation' ? value * unitScale : value)),
    }
  })
  return { name: clip.name, duration: clip.duration, tracks }
}

export function toThreeAnimation(animation: Animation, skeleton: Skeleton): AnimationClip {
  const ids = new Set(skeleton.joints.map((joint) => joint.id))
  const tracks = animation.tracks.map((track) => {
    if (!ids.has(track.jointId) || track.interpolation === 'CUBICSPLINE') throw new Error(`Unsupported animation track: ${track.jointId}`)
    const name = `${track.jointId}.${track.path === 'rotation' ? 'quaternion' : track.path === 'translation' ? 'position' : 'scale'}`
    const interpolation = track.interpolation === 'STEP' ? InterpolateDiscrete : InterpolateLinear
    const values = track.values.flatMap((value) => [...value])
    return track.path === 'rotation'
      ? new QuaternionKeyframeTrack(name, [...track.times], values, interpolation)
      : new VectorKeyframeTrack(name, [...track.times], values, interpolation)
  })
  return new AnimationClip(animation.name, animation.duration, tracks)
}

export function threeRestPose(skeleton: Skeleton): Record<string, Transform> {
  return Object.fromEntries(skeleton.joints.map((joint) => [joint.id, joint.rest]))
}

export function retargetThreeAnimation(
  source: Skeleton,
  target: Skeleton,
  clip: AnimationClip,
  options: AnimationOptions & { sourceProfile: Profile; targetProfile: Profile; sourceUnitScale?: number },
): { clip: AnimationClip; diagnostics: readonly Diagnostic[] } {
  const mapping = createMapping(source, target, options.sourceProfile, options.targetProfile)
  const errors = mapping.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')
  if (errors.length) throw new Error(errors.map((diagnostic) => diagnostic.message).join('; '))
  const animation = fromThreeAnimation(clip, source, options.sourceUnitScale)
  return { clip: toThreeAnimation(retargetAnimation(source, target, mapping.pairs, animation, options), target), diagnostics: mapping.diagnostics }
}

export function replaceThreeSkin(
  sourceRoot: Object3D,
  targetRig: ThreeSkeleton,
  sourceProfile: Profile,
  targetProfile: Profile,
): { root: Object3D; mesh: SkinnedMesh; diagnostics: readonly Diagnostic[] } {
  const root = cloneSkinnedScene(sourceRoot)
  const meshes: SkinnedMesh[] = []
  root.traverse((object) => { if ((object as SkinnedMesh).isSkinnedMesh) meshes.push(object as SkinnedMesh) })
  if (meshes.length !== 1) throw new Error('Skin replacement requires exactly one skinned mesh')
  const mesh = meshes[0]!
  if (targetRig.bones.length > 65535) throw new Error('Too many target bones')
  const source = fromThreeSkeleton(mesh.skeleton)
  const target = fromThreeSkeleton(targetRig)
  const mapping = createMapping(source, target, sourceProfile, targetProfile)
  const errors = mapping.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')
  if (errors.length) throw new Error(errors.map((diagnostic) => diagnostic.message).join('; '))
  const originalIndices = mesh.geometry.getAttribute('skinIndex')
  const originalWeights = mesh.geometry.getAttribute('skinWeight')
  if (!originalIndices || !originalWeights || originalIndices.itemSize !== 4 || originalWeights.itemSize !== 4 ||
      originalIndices.count !== originalWeights.count) throw new Error('Unsupported skin attributes')
  const vertices = Array.from({ length: originalIndices.count }, (_, vertex) =>
    Array.from({ length: 4 }, (_, slot) => {
      const bone = mesh.skeleton.bones[originalIndices.getComponent(vertex, slot)]
      if (!bone) throw new Error(`Invalid skin joint at vertex ${vertex}`)
      return { jointId: bone.uuid, weight: originalWeights.getComponent(vertex, slot) }
    }))
  const weights = remapSkinWeights(source, target, mapping.pairs, vertices)
  if (Object.values(mesh.geometry.morphAttributes).some((attributes) => (attributes?.length ?? 0) > 0) || mesh.geometry.getAttribute('tangent')) {
    throw new Error('Skin replacement does not support morph targets or tangent attributes')
  }
  const reverseMapping = createMapping(target, source, targetProfile, sourceProfile)
  const reverseErrors = reverseMapping.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')
  if (reverseErrors.length) throw new Error(reverseErrors.map((diagnostic) => diagnostic.message).join('; '))
  const alignment = retargetPose(target, source, reverseMapping.pairs, threeRestPose(target), {
    alignRestDirections: true, rootMotion: 'in-place',
  })
  root.traverse((object) => {
    const transform = alignment[object.uuid]
    if (transform) object.quaternion.set(...transform.rotation)
  })
  root.updateMatrixWorld(true)
  mesh.skeleton.update()
  const boneMatrices = mesh.skeleton.boneMatrices
  if (!boneMatrices) throw new Error('Missing bone matrices')
  mesh.geometry = mesh.geometry.clone()
  const positions = mesh.geometry.getAttribute('position')
  const normals = mesh.geometry.getAttribute('normal')
  if (!positions || positions.count !== originalIndices.count || (normals && normals.count !== positions.count)) {
    throw new Error('Invalid skin geometry')
  }
  const normalMatrices = normals ? mesh.skeleton.bones.map((_, index) => {
    const matrix = new Matrix4().fromArray(boneMatrices, index * 16)
    matrix.premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix)
    return new Matrix3().getNormalMatrix(matrix)
  }) : []
  const position = new Vector3()
  const normal = new Vector3()
  const transformedNormal = new Vector3()
  const blendedNormal = new Vector3()
  for (let vertex = 0; vertex < positions.count; vertex++) {
    position.fromBufferAttribute(positions, vertex)
    mesh.applyBoneTransform(vertex, position)
    positions.setXYZ(vertex, position.x, position.y, position.z)
    if (normals) {
      normal.fromBufferAttribute(normals, vertex)
      blendedNormal.set(0, 0, 0)
      for (let slot = 0; slot < 4; slot++) {
        const weight = originalWeights.getComponent(vertex, slot)
        if (!weight) continue
        const matrix = normalMatrices[originalIndices.getComponent(vertex, slot)]
        if (!matrix) throw new Error(`Invalid skin joint at vertex ${vertex}`)
        transformedNormal.copy(normal).applyMatrix3(matrix)
        blendedNormal.addScaledVector(transformedNormal, weight)
      }
      blendedNormal.normalize()
      normals.setXYZ(vertex, blendedNormal.x, blendedNormal.y, blendedNormal.z)
    }
  }
  const targetIndices = new Map(targetRig.bones.map((bone, index) => [bone.uuid, index]))
  const indicesArray = new Uint16Array(vertices.length * 4)
  const weightsArray = new Float32Array(vertices.length * 4)
  weights.vertices.forEach((vertex, vertexIndex) => vertex.forEach((influence, slot) => {
    const targetIndex = targetIndices.get(influence.jointId)
    if (targetIndex === undefined || slot >= 4) throw new Error('Invalid remapped skin influence')
    indicesArray[vertexIndex * 4 + slot] = targetIndex
    weightsArray[vertexIndex * 4 + slot] = influence.weight
  }))
  const originals = new Map<string, Object3D>()
  for (const bone of targetRig.bones) {
    let current: Object3D | null = bone
    while (current) { originals.set(current.uuid, current); current = current.parent }
  }
  const cloned = new Map<string, Object3D>()
  for (const original of originals.values()) {
    const object = original instanceof Bone ? new Bone() : new Object3D()
    object.name = original.name
    object.position.copy(original.position)
    object.quaternion.copy(original.quaternion)
    object.scale.copy(original.scale)
    cloned.set(original.uuid, object)
  }
  for (const original of originals.values()) {
    const object = cloned.get(original.uuid)!
    const parent = original.parent && cloned.get(original.parent.uuid)
    if (parent) parent.add(object)
    else root.add(object)
  }
  const bones = targetRig.bones.map((bone) => cloned.get(bone.uuid) as Bone)
  mesh.geometry.setAttribute('skinIndex', new Uint16BufferAttribute(indicesArray, 4))
  mesh.geometry.setAttribute('skinWeight', new Float32BufferAttribute(weightsArray, 4))
  root.updateMatrixWorld(true)
  const skeleton = new ThreeSkeletonClass(bones)
  skeleton.calculateInverses()
  mesh.bind(skeleton, mesh.matrixWorld)
  return { root, mesh, diagnostics: [...mapping.diagnostics, ...weights.diagnostics] }
}
