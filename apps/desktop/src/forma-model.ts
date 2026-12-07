import { join } from 'node:path'
import { CameraAgentError } from '@dreamloom/script-core/camera-agent'
import { app, utilityProcess } from 'electron'
import type { FormaModelOutput } from './camera-protocol.js'
import { loadFormaPackage } from './forma-package.js'

export async function generateFormaModel(script: string, signal: AbortSignal): Promise<FormaModelOutput> {
  try {
    const archive = await loadFormaPackage(process.env.DREAMLOOM_USER_DATA_DIR ?? app.getPath('userData'))
    if (signal.aborted) throw new CameraAgentError('ABORTED')
    const worker = utilityProcess.fork(join(app.getAppPath(), 'dist', 'forma-worker.cjs'), [], {
      serviceName: 'DreamHorse Forma',
      stdio: 'ignore',
      env: {},
    })
    let cancel = () => {}
    try {
      return await new Promise<FormaModelOutput>((resolve, reject) => {
        cancel = () => reject(new CameraAgentError('ABORTED'))
        signal.addEventListener('abort', cancel, { once: true })
        worker.once('spawn', () => worker.postMessage({ script, archive }))
        worker.once('message', resolve)
        worker.once('exit', () => resolve({ error: 'The Forma modeling process stopped before returning a model.' }))
      })
    } finally {
      signal.removeEventListener('abort', cancel)
      worker.kill()
    }
  } catch (error) {
    if (signal.aborted) throw new CameraAgentError('ABORTED')
    const message = error instanceof Error && error.message.trim() ? error.message.trim() : 'Forma could not generate the model.'
    return { error: message.slice(0, 600) }
  }
}
