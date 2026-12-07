import { once } from 'node:events'
import { gunzipSync } from 'node:zlib'
import { Parser } from 'tar'

export const formaEntryPath = 'package/lib/edge.mjs'
export const formaWasmPath = 'package/wasm/forma.wasm'
const WASM_HEADER = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])

export async function readFormaRuntimeArchive(archive: Uint8Array): Promise<{ wrapper: Buffer; wasm: Buffer }> {
  const tar = gunzipSync(archive, { maxOutputLength: 64 * 1024 * 1024 })
  const parts = new Map<string, Buffer>()
  const files = new Set<string>()
  let duplicate = false
  const parser = new Parser({
    strict: true,
    filter: (path, entry) => 'type' in entry && entry.type === 'File' && (path === formaEntryPath || path === formaWasmPath),
    onReadEntry(entry) {
      if (files.has(entry.path)) duplicate = true
      files.add(entry.path)
      const chunks: Buffer[] = []
      entry.on('data', (chunk: Buffer) => chunks.push(chunk))
      entry.on('end', () => parts.set(entry.path, Buffer.concat(chunks)))
    },
  })
  const complete = once(parser, 'end')
  parser.end(tar)
  await complete
  const wrapper = parts.get(formaEntryPath)
  const wasm = parts.get(formaWasmPath)
  if (duplicate || !wrapper?.length || !wasm?.subarray(0, WASM_HEADER.length).equals(WASM_HEADER)) {
    throw new Error('The npm package is missing its Forma runtime or contains invalid runtime files.')
  }
  return { wrapper, wasm }
}
