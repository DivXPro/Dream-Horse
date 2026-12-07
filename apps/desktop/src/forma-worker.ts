import type { FormaModelOutput } from './camera-protocol.js'
import { readFormaRuntimeArchive } from './forma-runtime-archive.js'

type FormaEngine = {
  createSession(): {
    eval(script: string, options: { strict: boolean; unit: 'm' }): {
      ok: boolean; text: string; parts: Record<string, { verts: number }>
    }
    exportSceneBytes(format: 'glb'): Uint8Array<ArrayBuffer>
    free(): void
  }
}

async function generateModel(script: string, archive: Uint8Array): Promise<FormaModelOutput> {
  const { wrapper, wasm } = await readFormaRuntimeArchive(archive)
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
