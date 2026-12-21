import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const path = require.resolve('three/addons/libs/fflate.module.js', {
  paths: [fileURLToPath(new URL('..', import.meta.url)), fileURLToPath(new URL('../../../apps/web/', import.meta.url))],
})
const { unzipSync } = await import(pathToFileURL(path).href)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

export async function readDownload(download) {
  assert.ok(download.suggestedFilename().endsWith('.zip'))
  const files = unzipSync(await readFile(await download.path()))
  const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']))
  const output = Buffer.from(files[manifest.result.path])
  assert.equal(hash(output), manifest.result.sha256)
  for (const entry of manifest.source.files) {
    assert.equal(files[entry.path].byteLength, entry.byteLength)
    assert.equal(hash(files[entry.path]), entry.sha256)
  }
  return { output, manifest, files }
}
