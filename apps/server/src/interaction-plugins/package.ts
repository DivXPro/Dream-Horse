import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'

const decompress = promisify(gunzip)
const utf8 = new TextDecoder('utf-8', { fatal: true })
const maxUnpackedBytes = 64 * 1024 * 1024
const maxFiles = 512
const maxGuideBytes = 64 * 1024

export const pluginEntryFile = 'plugin.mjs'
export const runtimeEntryFile = 'runtime.mjs'

const contentTypes = new Map([
  ['mjs', 'text/javascript; charset=utf-8'],
  ['js', 'text/javascript; charset=utf-8'],
  ['json', 'application/json; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['txt', 'text/plain; charset=utf-8'],
  ['md', 'text/markdown; charset=utf-8'],
  ['webp', 'image/webp'],
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['avif', 'image/avif'],
  ['webm', 'video/webm'],
  ['mp4', 'video/mp4'],
  ['mp3', 'audio/mpeg'],
  ['ogg', 'audio/ogg'],
  ['wav', 'audio/wav'],
  ['m4a', 'audio/mp4'],
  ['glb', 'model/gltf-binary'],
  ['gltf', 'model/gltf+json'],
  ['wasm', 'application/wasm'],
  ['bin', 'application/octet-stream'],
])

export function packageContentType(path: string): string | undefined {
  if (path.length > 384 || !path.split('/').every((part) => /^[a-z0-9_-][a-z0-9_.-]{0,127}$/i.test(part))) {
    return undefined
  }
  const file = path.slice(path.lastIndexOf('/') + 1)
  const extension = /\.([a-z0-9]+)$/i.exec(file)?.[1]
  return extension && contentTypes.get(extension.toLowerCase())
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseJson(bytes: Buffer): unknown {
  return JSON.parse(utf8.decode(bytes))
}

export function validateModule(bytes: Buffer): Buffer {
  if (!utf8.decode(bytes).trim()) throw new Error('Missing JavaScript module')
  return bytes
}

export function decodeAgentGuide(bytes: Buffer | undefined): string {
  if (!bytes || bytes.length > maxGuideBytes) throw new Error('Missing or oversized component guide')
  const guide = utf8.decode(bytes)
  if (!guide.trim()) throw new Error('Empty component guide')
  return guide
}

export async function unpackPlugin(bytes: Buffer): Promise<ReadonlyMap<string, Buffer>> {
  const archive = parseJson(await decompress(bytes, { maxOutputLength: maxUnpackedBytes }))
  if (!isRecord(archive) || archive.schemaVersion !== 1 || !isRecord(archive.files)) {
    throw new Error('Invalid plugin package')
  }
  const entries = Object.entries(archive.files)
  if (entries.length > maxFiles) throw new Error('Too many files in plugin package')
  const files = new Map<string, Buffer>()
  for (const [path, encoded] of entries) {
    if (!packageContentType(path) || typeof encoded !== 'string') throw new Error('Invalid plugin package file')
    const data = Buffer.from(encoded, 'base64')
    if (data.toString('base64') !== encoded) throw new Error('Invalid plugin file encoding')
    files.set(path, data)
  }
  const entry = files.get(pluginEntryFile)
  if (!entry) throw new Error('Missing plugin entry module')
  validateModule(entry)
  return files
}
