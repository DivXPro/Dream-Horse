import { decodeGlb } from '../gltf/index.ts'

export const filePath = file => file.webkitRelativePath || file.name

function normalized(path) {
  const parts = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!parts.length) throw new Error('资源路径超出所选目录')
      parts.pop()
    } else parts.push(part)
  }
  return parts.join('/')
}

async function resource(uri, entry, files, attachments) {
  if (uri.startsWith('data:')) {
    const response = await fetch(uri)
    return { bytes: new Uint8Array(await response.arrayBuffer()), type: response.headers.get('content-type')?.split(';')[0] }
  }
  if (/^(?:[\w+.-]+:|\/)/.test(uri)) throw new Error(`请选择本地相对路径资源：${uri}`)
  const relative = decodeURIComponent(uri.split(/[?#]/)[0])
  const path = normalized(filePath(entry).replace(/[^/]+$/, '') + relative)
  const matches = files.filter(file => file.webkitRelativePath ? filePath(file) === path : file.name === path.split('/').at(-1))
  if (matches.length !== 1) throw new Error(`无法定位资源，请选择包含此文件的目录：${uri}`)
  if (!attachments.has(path)) attachments.set(path, new Uint8Array(await matches[0].arrayBuffer()))
  return { bytes: attachments.get(path), type: matches[0].type }
}

export async function readDocument(entry, files) {
  const data = new Uint8Array(await entry.arrayBuffer())
  const entryPath = filePath(entry)
  const attachments = new Map([[entryPath, data]])
  const { json, binary } = /\.glb$/i.test(entry.name)
    ? decodeGlb(data)
    : { json: JSON.parse(new TextDecoder().decode(data)), binary: new Uint8Array() }
  if (json.asset?.version !== '2.0') throw new Error('需要 glTF 2.0 文件')
  const chunks = []
  let length = 0
  function append(bytes) {
    const offset = Math.ceil(length / 4) * 4
    length = offset + bytes.length
    chunks.push({ offset, bytes })
    return offset
  }
  const buffers = json.buffers ?? []
  const offsets = []
  for (const [index, buffer] of buffers.entries()) {
    const bytes = buffer.uri !== undefined ? (await resource(buffer.uri, entry, files, attachments)).bytes : binary
    if ((!buffer.uri && index !== 0) || !Number.isSafeInteger(buffer.byteLength) || buffer.byteLength < 0 || bytes.length < buffer.byteLength)
      throw new Error(`缓冲区 ${index} 的长度或引用无效`)
    offsets.push(append(bytes.subarray(0, buffer.byteLength)))
  }
  function relocate(view) {
    if (!buffers[view.buffer] || (view.byteOffset ?? 0) < 0 || (view.byteOffset ?? 0) + view.byteLength > buffers[view.buffer].byteLength)
      throw new Error('缓冲区视图越界')
    view.byteOffset = offsets[view.buffer] + (view.byteOffset ?? 0)
    view.buffer = 0
  }
  for (const view of json.bufferViews ?? []) {
    relocate(view)
    for (const ext of ['EXT_meshopt_compression', 'KHR_meshopt_compression']) {
      if (view.extensions?.[ext]) relocate(view.extensions[ext])
    }
  }
  for (const image of json.images ?? []) {
    if (image.uri === undefined) continue
    const { bytes, type } = await resource(image.uri, entry, files, attachments)
    const extension = image.uri.split(/[?#]/)[0].split('.').at(-1).toLowerCase()
    const mimeType = image.mimeType || (type?.startsWith('image/') && type) ||
      ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ktx2: 'image/ktx2', avif: 'image/avif' })[extension]
    if (!mimeType) throw new Error(`无法识别图片格式：${image.name ?? extension}`)
    json.bufferViews ??= []
    image.bufferView = json.bufferViews.length
    json.bufferViews.push({ buffer: 0, byteOffset: append(bytes), byteLength: bytes.length })
    image.mimeType = mimeType
    delete image.uri
  }
  const output = new Uint8Array(length)
  for (const { bytes, offset } of chunks) output.set(bytes, offset)
  if (buffers.length || length) json.buffers = [{ byteLength: length }]
  return { json, binary: output, entryPath, files: Array.from(attachments, ([path, bytes]) => ({ path, bytes })) }
}
