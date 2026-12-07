import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { create } from 'tar'
import type { AgentPluginRuntime } from '../../src/agent-plugins.js'

export const formaRuntimeUrl = 'https://registry.npmjs.org/forma-3d/-/forma-3d-0.4.5.tgz'
export const formaTools = ['create_camera_studio_forma_model']

export async function makeFormaRuntimeArchive(root: string, includeWasm = true): Promise<Buffer> {
  const directory = await mkdtemp(join(root, 'fixture-'))
  const entry = 'package/lib/edge.mjs'
  const wasm = 'package/wasm/forma.wasm'
  await mkdir(join(directory, 'package', 'lib'), { recursive: true })
  await writeFile(join(directory, entry), 'export const loadForma = () => {}')
  if (includeWasm) {
    await mkdir(join(directory, 'package', 'wasm'), { recursive: true })
    await writeFile(join(directory, wasm), Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]))
  }
  const file = join(directory, 'runtime.tgz')
  await create({ cwd: directory, file, gzip: true }, includeWasm ? [entry, wasm] : [entry])
  return readFile(file)
}

export function formaRuntimeManifest(bytes: Buffer): AgentPluginRuntime {
  return {
    id: 'forma-3d', version: '0.4.5', source: 'npm', url: formaRuntimeUrl,
    sha512: createHash('sha512').update(bytes).digest('base64'), maxBytes: 8 * 1024 * 1024,
    entry: 'package/lib/edge.mjs', wasm: 'package/wasm/forma.wasm',
  }
}
