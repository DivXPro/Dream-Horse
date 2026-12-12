import type { Animation, AnimationTrack, Skeleton, Transform } from '../src/index'
export { replaceGltfSkin } from './skin'

interface GltfNode {
  name?: string
  children?: number[]
  translation?: number[]
  rotation?: number[]
  scale?: number[]
  matrix?: number[]
}
interface Accessor {
  bufferView?: number
  byteOffset?: number
  componentType: number
  count: number
  type: string
  sparse?: unknown
  min?: number[]
  max?: number[]
}
interface BufferView {
  buffer: number
  byteOffset?: number
  byteLength: number
  byteStride?: number
}
interface GltfAnimation {
  name?: string
  samplers: { input: number; output: number; interpolation?: string }[]
  channels: { sampler: number; target: { node?: number; path: string } }[]
}
export interface GltfDocument {
  asset: { version: string }
  nodes?: GltfNode[]
  buffers?: { byteLength: number; uri?: string }[]
  bufferViews?: BufferView[]
  accessors?: Accessor[]
  animations?: GltfAnimation[]
  [key: string]: unknown
}
export interface GlbDocument {
  json: GltfDocument
  binary: Uint8Array
}

export function decodeGlb(input: Uint8Array): GlbDocument {
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength)
  if (input.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 ||
      view.getUint32(8, true) !== input.byteLength) throw new Error('Invalid GLB header')
  let offset = 12
  let json: GltfDocument | undefined
  let binary: Uint8Array | undefined
  while (offset < input.byteLength) {
    if (offset + 8 > input.byteLength) throw new Error('Invalid GLB chunk')
    const length = view.getUint32(offset, true)
    const type = view.getUint32(offset + 4, true)
    offset += 8
    if (length % 4 || offset + length > input.byteLength) throw new Error('Invalid GLB chunk length')
    const data = input.subarray(offset, offset + length)
    if (type === 0x4e4f534a && !json) json = JSON.parse(new TextDecoder().decode(data)) as GltfDocument
    else if (type === 0x004e4942 && !binary) binary = data.slice()
    else throw new Error('Unsupported GLB chunk')
    offset += length
  }
  if (!json || json.asset?.version !== '2.0') throw new Error('Invalid glTF document')
  return { json, binary: binary ?? new Uint8Array() }
}

export function encodeGlb(document: GlbDocument): Uint8Array {
  if (document.json.buffers && (document.json.buffers.length > 1 || document.json.buffers[0]?.uri)) throw new Error('GLB requires a single embedded buffer')
  if ((document.json.buffers?.[0]?.byteLength ?? 0) > document.binary.length) throw new Error('Binary buffer is too short')
  const json = new TextEncoder().encode(JSON.stringify(document.json))
  const jsonLength = Math.ceil(json.length / 4) * 4
  const binaryLength = Math.ceil(document.binary.length / 4) * 4
  const total = 12 + 8 + jsonLength + (binaryLength ? 8 + binaryLength : 0)
  const output = new Uint8Array(total)
  const view = new DataView(output.buffer)
  view.setUint32(0, 0x46546c67, true)
  view.setUint32(4, 2, true)
  view.setUint32(8, total, true)
  view.setUint32(12, jsonLength, true)
  view.setUint32(16, 0x4e4f534a, true)
  output.fill(0x20, 20, 20 + jsonLength)
  output.set(json, 20)
  if (binaryLength) {
    view.setUint32(20 + jsonLength, binaryLength, true)
    view.setUint32(24 + jsonLength, 0x004e4942, true)
    output.set(document.binary, 28 + jsonLength)
  }
  return output
}

function decomposeMatrix(matrix: number[]): Transform {
  if (matrix.length !== 16 || matrix.some((value) => !Number.isFinite(value)) ||
      Math.abs(matrix[3]!) > 1e-7 || Math.abs(matrix[7]!) > 1e-7 ||
      Math.abs(matrix[11]!) > 1e-7 || Math.abs(matrix[15]! - 1) > 1e-7) throw new Error('Invalid node matrix')
  let sx = Math.hypot(matrix[0]!, matrix[1]!, matrix[2]!)
  const sy = Math.hypot(matrix[4]!, matrix[5]!, matrix[6]!)
  const sz = Math.hypot(matrix[8]!, matrix[9]!, matrix[10]!)
  if (Math.min(sx, sy, sz) < 1e-12) throw new Error('Singular node matrix')
  const determinant = matrix[0]! * (matrix[5]! * matrix[10]! - matrix[6]! * matrix[9]!) -
    matrix[4]! * (matrix[1]! * matrix[10]! - matrix[2]! * matrix[9]!) +
    matrix[8]! * (matrix[1]! * matrix[6]! - matrix[2]! * matrix[5]!)
  if (determinant < 0) sx = -sx
  const m11 = matrix[0]! / sx, m12 = matrix[4]! / sy, m13 = matrix[8]! / sz
  const m21 = matrix[1]! / sx, m22 = matrix[5]! / sy, m23 = matrix[9]! / sz
  const m31 = matrix[2]! / sx, m32 = matrix[6]! / sy, m33 = matrix[10]! / sz
  if (Math.abs(m11 * m12 + m21 * m22 + m31 * m32) > 1e-5 ||
      Math.abs(m11 * m13 + m21 * m23 + m31 * m33) > 1e-5 ||
      Math.abs(m12 * m13 + m22 * m23 + m32 * m33) > 1e-5) throw new Error('Sheared node matrix is unsupported')
  let x: number, y: number, z: number, w: number
  const trace = m11 + m22 + m33
  if (trace > 0) {
    const factor = 2 * Math.sqrt(trace + 1)
    w = factor / 4; x = (m32 - m23) / factor; y = (m13 - m31) / factor; z = (m21 - m12) / factor
  } else if (m11 > m22 && m11 > m33) {
    const factor = 2 * Math.sqrt(1 + m11 - m22 - m33)
    w = (m32 - m23) / factor; x = factor / 4; y = (m12 + m21) / factor; z = (m13 + m31) / factor
  } else if (m22 > m33) {
    const factor = 2 * Math.sqrt(1 + m22 - m11 - m33)
    w = (m13 - m31) / factor; x = (m12 + m21) / factor; y = factor / 4; z = (m23 + m32) / factor
  } else {
    const factor = 2 * Math.sqrt(1 + m33 - m11 - m22)
    w = (m21 - m12) / factor; x = (m13 + m31) / factor; y = (m23 + m32) / factor; z = factor / 4
  }
  const length = Math.hypot(x, y, z, w)
  return {
    translation: [matrix[12]!, matrix[13]!, matrix[14]!],
    rotation: [x / length, y / length, z / length, w / length],
    scale: [sx, sy, sz],
  }
}

export function gltfSkeleton(document: GltfDocument, unitScale = 1): Skeleton {
  if (!Number.isFinite(unitScale) || unitScale <= 0) throw new Error('Invalid unit scale')
  const nodes = document.nodes ?? []
  const parents = new Map<number, number>()
  nodes.forEach((node, index) => node.children?.forEach((child) => {
    if (!nodes[child] || parents.has(child)) throw new Error(`Invalid node hierarchy: ${child}`)
    parents.set(child, index)
  }))
  return { joints: nodes.map((node, index) => {
    if (node.matrix && (node.translation || node.rotation || node.scale)) throw new Error(`Invalid node transform: ${index}`)
    const matrixTransform = node.matrix ? decomposeMatrix(node.matrix) : undefined
    const translation = matrixTransform?.translation ?? node.translation ?? [0, 0, 0]
    const rotation = matrixTransform?.rotation ?? node.rotation ?? [0, 0, 0, 1]
    const scale = matrixTransform?.scale ?? node.scale ?? [1, 1, 1]
    if (translation.length !== 3 || rotation.length !== 4 || scale.length !== 3) throw new Error(`Invalid node transform: ${index}`)
    return {
      id: String(index), name: node.name ?? '', parentId: parents.has(index) ? String(parents.get(index)) : null,
      rest: {
        translation: translation.map((value) => value * unitScale) as unknown as Transform['translation'],
        rotation: rotation as unknown as Transform['rotation'], scale: scale as unknown as Transform['scale'],
      },
    }
  }) }
}

function readAccessor(document: GltfDocument, buffers: readonly Uint8Array[], index: number): number[][] {
  const accessor = document.accessors?.[index]
  if (!accessor) throw new Error(`Missing accessor: ${index}`)
  if (accessor.sparse) throw new Error('Unsupported sparse accessor')
  const bufferView = document.bufferViews?.[accessor.bufferView ?? -1]
  const buffer = bufferView && buffers[bufferView.buffer]
  const size = ({ SCALAR: 1, VEC3: 3, VEC4: 4 } as Record<string, number>)[accessor.type]
  if (!bufferView || !buffer || !size || accessor.componentType !== 5126) throw new Error(`Unsupported accessor: ${index}`)
  const stride = bufferView.byteStride ?? size * 4
  const start = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  if (stride < size * 4 || accessor.count < 0 || start < (bufferView.byteOffset ?? 0) ||
      start + Math.max(0, accessor.count - 1) * stride + (accessor.count ? size * 4 : 0) > (bufferView.byteOffset ?? 0) + bufferView.byteLength ||
      (bufferView.byteOffset ?? 0) + bufferView.byteLength > buffer.length) throw new Error(`Invalid accessor bounds: ${index}`)
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  return Array.from({ length: accessor.count }, (_, row) => Array.from({ length: size }, (_, column) => view.getFloat32(start + row * stride + column * 4, true)))
}

export function readGltfAnimation(document: GltfDocument, buffers: readonly Uint8Array[], index: number, unitScale = 1): Animation {
  const animation = document.animations?.[index]
  if (!animation || !Number.isFinite(unitScale) || unitScale <= 0) throw new Error('Invalid animation or unit scale')
  const tracks: AnimationTrack[] = animation.channels.map((channel) => {
    const sampler = animation.samplers[channel.sampler]
    const node = channel.target.node
    const path = channel.target.path
    if (!sampler || node === undefined || !document.nodes?.[node] || (path !== 'rotation' && path !== 'translation' && path !== 'scale')) {
      throw new Error('Unsupported animation channel')
    }
    const interpolation = sampler.interpolation ?? 'LINEAR'
    if (interpolation !== 'LINEAR' && interpolation !== 'STEP') throw new Error(`Unsupported interpolation: ${interpolation}`)
    const times = readAccessor(document, buffers, sampler.input).map((value) => {
      if (value.length !== 1) throw new Error('Invalid time accessor')
      return value[0]!
    })
    const values = readAccessor(document, buffers, sampler.output).map((value) => path === 'translation' ? value.map((item) => item * unitScale) : value)
    return { jointId: String(node), path, interpolation, times, values }
  })
  return { name: animation.name ?? `animation-${index}`, duration: tracks.reduce((max, track) =>
    track.times.reduce((trackMax, time) => Math.max(trackMax, time), max), 0), tracks }
}

export function writeGltfAnimation(document: GlbDocument, animation: Animation): GlbDocument {
  const json = structuredClone(document.json)
  if (!json.buffers || json.buffers.length !== 1 || json.buffers[0]!.uri) throw new Error('Requires a single embedded buffer')
  if (json.buffers[0]!.byteLength > document.binary.length) throw new Error('Binary buffer is too short')
  json.bufferViews ??= []
  json.accessors ??= []
  json.animations ??= []
  const chunks: Uint8Array[] = [document.binary]
  let length = document.binary.length
  const append = (values: readonly number[], type: 'SCALAR' | 'VEC3' | 'VEC4') => {
    const padding = (4 - length % 4) % 4
    if (padding) { chunks.push(new Uint8Array(padding)); length += padding }
    const data = new Uint8Array(values.length * 4)
    const view = new DataView(data.buffer)
    values.forEach((value, index) => view.setFloat32(index * 4, value, true))
    const bufferView = json.bufferViews!.length
    json.bufferViews!.push({ buffer: 0, byteOffset: length, byteLength: data.length })
    const accessor = json.accessors!.length
    const width = type === 'SCALAR' ? 1 : type === 'VEC3' ? 3 : 4
    json.accessors!.push({ bufferView, componentType: 5126, count: values.length / width, type,
      ...(type === 'SCALAR' ? {
        min: [values.reduce((minimum, value) => Math.min(minimum, value), Infinity)],
        max: [values.reduce((maximum, value) => Math.max(maximum, value), -Infinity)],
      } : {}) })
    chunks.push(data)
    length += data.length
    return accessor
  }
  const result: GltfAnimation = { name: animation.name, samplers: [], channels: [] }
  for (const track of animation.tracks) {
    const node = Number(track.jointId)
    const width = track.path === 'rotation' ? 4 : 3
    if (!Number.isInteger(node) || !json.nodes?.[node] || track.interpolation === 'CUBICSPLINE' ||
        !track.times.length || track.times.length !== track.values.length ||
        track.times.some((time, index) => !Number.isFinite(time) || time < 0 || (index > 0 && time <= track.times[index - 1]!)) ||
        track.values.some((value) => value.length !== width || value.some((component) => !Number.isFinite(component)))) {
      throw new Error(`Unsupported animation track: ${track.jointId}`)
    }
    const targetNode = json.nodes[node]!
    if (targetNode.matrix) {
      const transform = decomposeMatrix(targetNode.matrix)
      delete targetNode.matrix
      targetNode.translation = [...transform.translation]
      targetNode.rotation = [...transform.rotation]
      targetNode.scale = [...transform.scale]
    }
    const input = append(track.times, 'SCALAR')
    const output = append(track.values.flatMap((value) => [...value]), width === 4 ? 'VEC4' : 'VEC3')
    const sampler = result.samplers.length
    result.samplers.push({ input, output, interpolation: track.interpolation })
    result.channels.push({ sampler, target: { node, path: track.path } })
  }
  json.animations.push(result)
  json.buffers[0]!.byteLength = length
  const binary = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { binary.set(chunk, offset); offset += chunk.length }
  return { json, binary }
}
