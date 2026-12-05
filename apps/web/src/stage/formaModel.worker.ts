import { loadForma } from 'forma-3d/edge'
import wasmUrl from 'forma-3d/forma.wasm?url'

export type FormaModelOutput = { glb: ArrayBuffer; vertexCount: number } | { error: string }

self.onmessage = async ({ data: script }: MessageEvent<string>) => {
  try {
    const engine = await loadForma(wasmUrl)
    const session = engine.createSession()
    try {
      const model = session.eval(script, { strict: true, unit: 'm' })
      if (!model.ok) throw new Error(model.text)
      const vertexCount = Object.values(model.parts).reduce((total, part) => total + part.verts, 0)
      if (vertexCount === 0) throw new Error('The script did not produce any geometry.')
      const glb = session.exportSceneBytes('glb').buffer as ArrayBuffer
      if (glb.byteLength > 20 * 1024 * 1024) throw new Error('The model exceeds the 20 MiB stage asset limit.')
      self.postMessage({ glb, vertexCount } satisfies FormaModelOutput, { transfer: [glb] })
    } finally {
      session.free()
    }
  } catch (error) {
    const message = error instanceof Error && error.message.trim() ? error.message.trim() : 'Forma could not generate the model.'
    self.postMessage({ error: message.slice(0, 600) } satisfies FormaModelOutput)
  }
}
