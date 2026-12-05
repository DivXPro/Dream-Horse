import { once } from 'node:events'
import { Parser } from 'tar'
import type { FormaModelOutput } from './camera-protocol.js'

type FormaEngine = {
  createSession(): {
    eval(script: string, options: { strict: boolean; unit: 'm' }): {
      ok: boolean; text: string; parts: Record<string, { verts: number }>
    }
    exportSceneBytes(format: 'glb'): Uint8Array<ArrayBuffer>
    free(): void
  }
}

const wrapperPath = 'package/lib/edge.mjs'
const wasmPath = 'package/wasm/forma.wasm'

async function generateModel(script: string, archive: Uint8Array): Promise<FormaModelOutput> {
  const parts = new Map<string, Buffer>()
  const parser = new Parser({
    strict: true,
    filter: (path, entry) => 'type' in entry && entry.type === 'File' && (path === wrapperPath || path === wasmPath),
    onReadEntry(entry) {
      const chunks: Buffer[] = []
      entry.on('data', (chunk: Buffer) => chunks.push(chunk))
      entry.on('end', () => parts.set(entry.path, Buffer.concat(chunks)))
    },
  })
  const complete = once(parser, 'end')
  parser.end(Buffer.from(archive))
  await complete
  const wrapper = parts.get(wrapperPath)
  const wasm = parts.get(wasmPath)
  if (!wrapper || !wasm) throw new Error('The npm package is missing its Forma runtime.')

  const { loadForma } = await import(`data:text/javascript;base64,${wrapper.toString('base64')}`) as {
    loadForma(wasm: Uint8Array): Promise<FormaEngine>
  }
  const engine = await loadForma(wasm)
  const session = engine.createSession()
  try {
    const model = session.eval(script, { strict: true, unit: 'm' })
    if (!model.ok) throw new Error(model.text)
    const vertexCount = Object.values(model.parts).reduce((total, part) => total + part.verts, 0)
    if (!vertexCount) throw new Error('The script did not produce any geometry.')
    const bytes = session.exportSceneBytes('glb')
    if (bytes.byteLength > 20 * 1024 * 1024) throw new Error('The model exceeds the 20 MiB stage asset limit.')
    const glb = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    return { glb, vertexCount }
  } finally {
    session.free()
  }
}

const parentPort = process.parentPort
if (!parentPort) throw new Error('Forma requires an Electron utility process')

parentPort.once('message', async ({ data }: { data: { script: string; archive: Uint8Array } }) => {
  try {
    parentPort.postMessage(await generateModel(data.script, data.archive))
  } catch (error) {
    const message = error instanceof Error && error.message.trim() ? error.message.trim() : 'Forma could not generate the model.'
    parentPort.postMessage({ error: message.slice(0, 600) } satisfies FormaModelOutput)
  }
})
