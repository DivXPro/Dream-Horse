import { remapSkinWeights, validateSkeleton } from '../src/index'
import type { Diagnostic, JointPair, Skeleton, Transform } from '../src/index'
import { gltfSkeleton } from './index'
import type { GlbDocument } from './index'
import { fitMatrix, fitSkinSegments, twistWeights } from './skin-fit'
import { removeSourceRig } from './skin-nodes'

type Node = { name?: string; children?: number[]; mesh?: number; skin?: number; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; extensions?: unknown }
type Skin = { joints: number[]; inverseBindMatrices?: number; skeleton?: number }
type Primitive = { attributes: Record<string, number>; targets?: unknown; extensions?: unknown }
type Accessor = { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean; sparse?: unknown; min?: number[]; max?: number[] }
type View = { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; extensions?: unknown }
type Scene = { nodes?: number[] }
type SkinJson = { nodes: Node[]; skins: Skin[]; meshes: { primitives: Primitive[] }[]; accessors: Accessor[]; bufferViews: View[]; scenes: Scene[]; scene?: number; extensionsRequired?: string[] }

function matrix(transform: Transform): number[] {
  const [x, y, z, w] = transform.rotation
  const [sx, sy, sz] = transform.scale
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    ...transform.translation, 1,
  ]
}

function multiply(left: number[], right: number[]): number[] {
  return Array.from({ length: 16 }, (_, index) => {
    const row = index % 4, column = Math.floor(index / 4)
    return Array.from({ length: 4 }, (_, k) => left[k * 4 + row]! * right[column * 4 + k]!).reduce((a, b) => a + b, 0)
  })
}

function worldMatrices(skeleton: Skeleton): number[][] {
  const matrices: number[][] = []
  const resolve = (index: number): number[] => {
    if (matrices[index]) return matrices[index]!
    const joint = skeleton.joints[index]!
    const local = matrix(joint.rest)
    return matrices[index] = joint.parentId === null ? local : multiply(resolve(Number(joint.parentId)), local)
  }
  return skeleton.joints.map((_, index) => resolve(index))
}

function inverse(input: number[]): number[] {
  const rows = Array.from({ length: 4 }, (_, row) => [
    ...Array.from({ length: 4 }, (_, column) => input[column * 4 + row]!),
    ...Array.from({ length: 4 }, (_, column) => Number(row === column)),
  ])
  for (let column = 0; column < 4; column++) {
    let pivot = column
    for (let row = column + 1; row < 4; row++) if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) pivot = row
    if (Math.abs(rows[pivot]![column]!) < 1e-12) throw new Error('Singular skin transform')
    ;[rows[column], rows[pivot]] = [rows[pivot]!, rows[column]!]
    const divisor = rows[column]![column]!
    rows[column] = rows[column]!.map((value) => value / divisor)
    for (let row = 0; row < 4; row++) {
      if (row === column) continue
      const factor = rows[row]![column]!
      rows[row] = rows[row]!.map((value, index) => value - factor * rows[column]![index]!)
    }
  }
  return Array.from({ length: 16 }, (_, index) => rows[index % 4]![4 + Math.floor(index / 4)]!)
}

function readAttribute(json: SkinJson, binary: Uint8Array, index: number, kind: 'joints' | 'weights' | 'position' | 'normal'): number[][] {
  const accessor = json.accessors?.[index]
  const view = accessor && json.bufferViews?.[accessor.bufferView ?? -1]
  const component = accessor?.componentType
  const size = component === 5121 ? 1 : component === 5123 ? 2 : component === 5126 ? 4 : 0
  const width = kind === 'position' || kind === 'normal' ? 3 : 4
  if (!accessor || accessor.sparse || accessor.type !== `VEC${width}` || !Number.isSafeInteger(accessor.count) || accessor.count < 0 ||
      (width === 3 && (component !== 5126 || accessor.normalized)) ||
      !size || (kind === 'joints' && (component === 5126 || accessor.normalized)) ||
      (kind === 'weights' && component !== 5126 && !accessor.normalized)) throw new Error(`Unsupported ${kind} accessor`)
  if (accessor.bufferView === undefined) return Array.from({ length: accessor.count }, () => Array<number>(width).fill(0))
  if (!view || view.extensions || view.buffer !== 0) throw new Error(`Unsupported ${kind} buffer view`)
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  const stride = view.byteStride ?? width * size
  if (stride < width * size || start < (view.byteOffset ?? 0) ||
      start + Math.max(0, accessor.count - 1) * stride + (accessor.count ? width * size : 0) > (view.byteOffset ?? 0) + view.byteLength ||
      (view.byteOffset ?? 0) + view.byteLength > binary.length) throw new Error(`Invalid ${kind} accessor bounds`)
  const data = new DataView(binary.buffer, binary.byteOffset, binary.byteLength)
  return Array.from({ length: accessor.count }, (_, row) => Array.from({ length: width }, (_, column) => {
    const offset = start + row * stride + column * size
    const value = component === 5121 ? data.getUint8(offset) : component === 5123 ? data.getUint16(offset, true) : data.getFloat32(offset, true)
    return kind === 'weights' && component !== 5126 ? value / (component === 5121 ? 255 : 65535) : value
  }))
}

function point(m: number[], v: number[]): [number, number, number] {
  return [0, 1, 2].map(k => m[k]! * v[0]! + m[k + 4]! * v[1]! + m[k + 8]! * v[2]! + m[k + 12]!) as [number, number, number]
}

function normal(m: number[], v: number[]): number[] {
  const [a, b, c, , d, e, f, , g, h, i] = m as [number, number, number, number, number, number, number, number, number, number, number]
  const [x, y, z] = v as [number, number, number]
  const result = [(e*i-f*h)*x + (c*h-b*i)*y + (b*f-c*e)*z,
    (f*g-d*i)*x + (a*i-c*g)*y + (c*d-a*f)*z, (d*h-e*g)*x + (b*g-a*h)*y + (a*e-b*d)*z]
  const length = Math.hypot(...result)
  const det = a*(e*i-f*h) + b*(f*g-d*i) + c*(d*h-e*g)
  if (!(length > 0) || !Number.isFinite(length) || det === 0) throw new Error('Invalid baked normal')
  return result.map(value => value * Math.sign(det) / length)
}

export function replaceGltfSkin(source: GlbDocument, target: GlbDocument, pairs: readonly JointPair[]): { document: GlbDocument; diagnostics: readonly Diagnostic[] } {
  const json = structuredClone(source.json)
  const input = json as unknown as SkinJson
  const rig = target.json as unknown as SkinJson
  if (source.json.buffers?.length !== 1 || source.json.buffers[0]!.byteLength > source.binary.length ||
      target.json.buffers?.length !== 1 || target.json.buffers[0]!.byteLength > target.binary.length) throw new Error('Skin replacement requires one supplied buffer per document')
  if (input.extensionsRequired?.length || rig.extensionsRequired?.length) throw new Error('Required glTF extensions are unsupported')
  const nodes = input.nodes ?? []
  const skinned = nodes.map((node, index) => ({ node, index })).filter(({ node }) => node.mesh !== undefined && node.skin !== undefined)
  if (skinned.length !== 1 || !input.skins?.[skinned[0]!.node.skin!] || rig.skins?.length !== 1) throw new Error('Requires one source skinned mesh and one target skin')
  const { node, index: meshIndex } = skinned[0]!
  const mesh = input.meshes?.[node.mesh!]
  const sourceSkin = input.skins[node.skin!]!
  const targetSkin = rig.skins[0]!
  if (!mesh || !mesh.primitives.length || targetSkin.joints.length > 65535 || !targetSkin.joints.length) throw new Error('Invalid skin or mesh')
  if (node.extensions || nodes.some((other) => other !== node && other.mesh === node.mesh)) throw new Error('Shared or extended skinned mesh is unsupported')
  if (mesh.primitives.some((primitive) => primitive.targets)) throw new Error('Morph targets are unsupported')
  if (mesh.primitives.some((primitive) => primitive.extensions || primitive.attributes.TANGENT !== undefined ||
      Object.keys(primitive.attributes).some((name) => /^JOINTS_[1-9]|^WEIGHTS_[1-9]/.test(name)))) throw new Error('Unsupported mesh attributes or extensions')
  const sourceSkeleton = gltfSkeleton(json)
  const targetSkeleton = gltfSkeleton(target.json)
  const errors = [...validateSkeleton(sourceSkeleton), ...validateSkeleton(targetSkeleton)]
  if (errors.length) throw new Error(errors.map((item) => item.message).join('; '))
  const targetIds = new Set(targetSkin.joints.map(String))
  if (targetIds.size !== targetSkin.joints.length || targetSkin.joints.some((joint) => !rig.nodes?.[joint]) ||
      pairs.some((pair) => !targetIds.has(pair.targetId))) throw new Error('Invalid target skin joints or mapping')
  const included = new Set<number>()
  for (const joint of targetSkin.joints) {
    let current: string | null = String(joint)
    while (current !== null) {
      const index: number = Number(current)
      const targetNode = rig.nodes[index]!
      if (targetNode.extensions || targetNode.mesh !== undefined || targetNode.skin !== undefined) throw new Error('Unsupported target skeleton node')
      included.add(index)
      current = targetSkeleton.joints[index]!.parentId
    }
  }
  if (targetSkin.skeleton !== undefined && !included.has(targetSkin.skeleton)) throw new Error('Invalid target skeleton root')
  if (!input.scenes?.[input.scene ?? 0]) throw new Error('Missing default scene')
  let meshRoot = meshIndex
  while (sourceSkeleton.joints[meshRoot]!.parentId !== null) meshRoot = Number(sourceSkeleton.joints[meshRoot]!.parentId)
  const meshScenes = input.scenes.filter(scene => scene.nodes?.includes(meshRoot))
  if (!meshScenes.length) throw new Error('Skinned mesh is not in a scene')
  const nodeMap = new Map<number, number>()
  for (const index of included) {
    const original = rig.nodes[index]!
    const copy: Node = {}
    for (const key of ['name', 'matrix', 'translation', 'rotation', 'scale'] as const) {
      if (original[key] !== undefined) Object.assign(copy, { [key]: structuredClone(original[key]) })
    }
    nodeMap.set(index, nodes.length)
    nodes.push(copy)
  }
  for (const index of included) {
    const parent = targetSkeleton.joints[index]!.parentId
    const copyIndex = nodeMap.get(index)!
    if (parent === null) meshScenes.forEach(scene => scene.nodes!.push(copyIndex))
    else {
      const parentNode = nodes[nodeMap.get(Number(parent))!]!
      ;(parentNode.children ??= []).push(copyIndex)
    }
  }
  input.bufferViews ??= []
  input.accessors ??= []
  const chunks = [source.binary]
  let length = source.binary.length
  const append = (data: Uint8Array, componentType: number, type: string, count: number) => {
    const padding = (4 - length % 4) % 4
    if (padding) { chunks.push(new Uint8Array(padding)); length += padding }
    const bufferView = input.bufferViews.length
    input.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: data.length })
    const accessor = input.accessors.length
    input.accessors.push({ bufferView, componentType, count, type })
    chunks.push(data); length += data.length
    return accessor
  }
  const diagnostics: Diagnostic[] = []
  const targetIndices = new Map(targetSkin.joints.map((joint, index) => [String(joint), index]))
  const sourceWorld = worldMatrices(sourceSkeleton)
  const targetWorld = worldMatrices(targetSkeleton)
  const meshWorld = sourceWorld[meshIndex]!
  const meshInverse = inverse(meshWorld)
  const sourceIds = new Set(sourceSkin.joints.map(String))
  if (sourceIds.size !== sourceSkin.joints.length || sourceSkin.joints.some(joint => !sourceWorld[joint]) ||
      pairs.some(pair => sourceSkeleton.joints[Number(pair.sourceId)]?.id !== pair.sourceId) ||
      new Set(pairs.map(pair => pair.targetId)).size !== pairs.length) throw new Error('Invalid source joints or mapping')
  const fits = fitSkinSegments(sourceSkeleton, pairs, sourceWorld, targetWorld)
  const bake = new Map(Array.from(fits, ([id, fit]) => [id, multiply(meshInverse, multiply(fitMatrix(fit), meshWorld))]))
  const distribute = twistWeights(targetSkeleton, pairs, targetWorld, targetSkin.joints)
  let sourceBinds: number[][] = sourceSkin.joints.map(() => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  if (sourceSkin.inverseBindMatrices !== undefined) {
    const accessor = input.accessors[sourceSkin.inverseBindMatrices]
    const view = accessor && input.bufferViews[accessor.bufferView ?? -1]
    const start = (view?.byteOffset ?? 0) + (accessor?.byteOffset ?? 0)
    const stride = view?.byteStride ?? 64
    if (!accessor || !view || accessor.sparse || view.extensions || view.buffer !== 0 || accessor.type !== 'MAT4' ||
        accessor.componentType !== 5126 || accessor.count !== sourceSkin.joints.length || stride < 64 ||
        start < (view.byteOffset ?? 0) || start + Math.max(0, accessor.count - 1) * stride + 64 > (view.byteOffset ?? 0) + view.byteLength ||
        (view.byteOffset ?? 0) + view.byteLength > source.binary.length) throw new Error('Unsupported inverse bind matrices')
    const data = new DataView(source.binary.buffer, source.binary.byteOffset, source.binary.byteLength)
    sourceBinds = sourceSkin.joints.map((_, joint) => Array.from({ length: 16 }, (_, component) => data.getFloat32(start + joint * stride + component * 4, true)))
  }
  const checked = new Set<number>()
  for (const primitive of mesh.primitives) {
    const joints = readAttribute(input, source.binary, primitive.attributes.JOINTS_0!, 'joints')
    const weights = readAttribute(input, source.binary, primitive.attributes.WEIGHTS_0!, 'weights')
    const position = input.accessors[primitive.attributes.POSITION!]
    if (joints.length !== weights.length || position?.count !== joints.length) throw new Error('Invalid skin attribute counts')
    const vertices = joints.map((row, vertex) => row.map((joint, slot) => {
      if (!Number.isInteger(joint) || !sourceSkin.joints[joint] && sourceSkin.joints[joint] !== 0) throw new Error(`Invalid skin joint at vertex ${vertex}`)
      if (weights[vertex]![slot]! > 0 && !checked.has(joint)) {
        const bind = multiply(sourceWorld[sourceSkin.joints[joint]!]!, sourceBinds[joint]!)
        if (bind.some((value, index) => !Number.isFinite(value) || Math.abs(value - meshWorld[index]!) > 1e-4 * Math.max(1, Math.abs(meshWorld[index]!)))) {
          throw new Error('Source skin is not in its bind pose')
        }
        checked.add(joint)
      }
      return { jointId: String(sourceSkin.joints[joint]), weight: weights[vertex]![slot]! }
    }))
    const result = remapSkinWeights(sourceSkeleton, targetSkeleton, pairs, vertices)
    diagnostics.push(...result.diagnostics)
    const jointBytes = new Uint8Array(joints.length * 8)
    const weightBytes = new Uint8Array(joints.length * 16)
    const jointView = new DataView(jointBytes.buffer), weightView = new DataView(weightBytes.buffer)
    const positions = readAttribute(input, source.binary, primitive.attributes.POSITION!, 'position')
    const normals = primitive.attributes.NORMAL === undefined ? undefined : readAttribute(input, source.binary, primitive.attributes.NORMAL, 'normal')
    if (normals && normals.length !== joints.length) throw new Error('Invalid normal count')
    const bakedPositions = new Float32Array(joints.length * 3)
    const bakedNormals = normals && new Float32Array(joints.length * 3)
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    result.vertices.forEach((vertex, index) => {
      const transform = Array<number>(16).fill(0)
      for (const influence of vertex) {
        const m = bake.get(influence.jointId)!
        for (let k = 0; k < 16; k++) transform[k] = transform[k]! + influence.weight * m[k]!
      }
      const position = point(transform, positions[index]!).map(Math.fround)
      if (!position.every(Number.isFinite)) throw new Error('Invalid baked position')
      bakedPositions.set(position, index * 3)
      position.forEach((value, k) => { min[k] = Math.min(min[k]!, value); max[k] = Math.max(max[k]!, value) })
      if (normals && bakedNormals) bakedNormals.set(normal(transform, normals[index]!), index * 3)
      distribute(vertex, point(meshWorld, position)).forEach((influence, slot) => {
        const targetIndex = targetIndices.get(influence.jointId)
        if (targetIndex === undefined || slot >= 4) throw new Error('Invalid remapped influence')
        jointView.setUint16(index * 8 + slot * 2, targetIndex, true)
        weightView.setFloat32(index * 16 + slot * 4, influence.weight, true)
      })
    })
    const positionIndex = append(new Uint8Array(bakedPositions.buffer), 5126, 'VEC3', joints.length)
    Object.assign(input.accessors[positionIndex]!, { min, max })
    primitive.attributes.POSITION = positionIndex
    if (bakedNormals) primitive.attributes.NORMAL = append(new Uint8Array(bakedNormals.buffer), 5126, 'VEC3', joints.length)
    primitive.attributes.JOINTS_0 = append(jointBytes, 5123, 'VEC4', joints.length)
    primitive.attributes.WEIGHTS_0 = append(weightBytes, 5126, 'VEC4', joints.length)
  }
  const bindBytes = new Uint8Array(targetSkin.joints.length * 64)
  const bindView = new DataView(bindBytes.buffer)
  targetSkin.joints.forEach((joint, index) => multiply(inverse(targetWorld[joint]!), meshWorld)
    .forEach((value, component) => bindView.setFloat32(index * 64 + component * 4, value, true)))
  const inverseBindMatrices = append(bindBytes, 5126, 'MAT4', targetSkin.joints.length)
  const replacement: Skin = { joints: targetSkin.joints.map((joint) => nodeMap.get(joint)!), inverseBindMatrices }
  if (targetSkin.skeleton !== undefined) replacement.skeleton = nodeMap.get(targetSkin.skeleton)!
  const oldJoints = [...new Set(input.skins.flatMap(skin => skin.joints))]
  if (oldJoints.some(joint => !sourceWorld[joint])) throw new Error('Invalid source skin joint')
  input.skins = [replacement]
  node.skin = 0
  const names = new Set(Array.from(included, index => rig.nodes[index]!.name ?? ''))
  const discarded = removeSourceRig(json, nodes, input.scenes, input.skins, sourceSkeleton, oldJoints, meshIndex, names)
  if (discarded) diagnostics.push({ severity: 'warning', code: 'removed_source_tracks', message: `Removed ${discarded} animation channels on replaced joints` })
  json.buffers![0]!.byteLength = length
  delete json.buffers![0]!.uri
  const binary = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { binary.set(chunk, offset); offset += chunk.length }
  return { document: { json, binary }, diagnostics }
}
