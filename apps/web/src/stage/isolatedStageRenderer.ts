import { appConfig } from '../config.js'
import { CameraAgentError, cameraPreviewLimits } from '@dreamloom/script-core'
import type { StagePreviewCamera } from './cameraPreviewRenderer.js'
import { assertCameraAgentActive, type CameraExportCommand } from './desktopCamera.js'
import type { StageRenderer, StageRendererConfig } from './stageRendererFrame.js'

export async function abortable<Result>(work: Promise<Result>, signal: AbortSignal): Promise<Result> {
  let cancel: () => void = () => {}
  const aborted = new Promise<never>((_resolve, reject) => {
    cancel = () => reject(new CameraAgentError('ABORTED'))
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
  })
  try {
    return await Promise.race([work, aborted])
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

export function createStageRendererFrame(signal: AbortSignal) {
  const frame = document.createElement('iframe')
  frame.title = 'Camera Studio renderer'
  frame.tabIndex = -1
  frame.inert = true
  frame.setAttribute('aria-hidden', 'true')
  Object.assign(frame.style, {
    position: 'fixed', top: '0', left: '0', border: '0',
    width: `${cameraPreviewLimits.width}px`, height: `${cameraPreviewLimits.height}px`,
    opacity: '0', pointerEvents: 'none', zIndex: '-1',
  })
  const url = new URL(location.pathname, location.origin)
  url.searchParams.set('stage-renderer', '')
  frame.src = url.href

  let loadedDocument: Document | null = null
  const ready = new Promise<StageRenderer>((resolve, reject) => {
    const remove = () => {
      window.removeEventListener('message', receive)
      signal.removeEventListener('abort', cancel)
      clearTimeout(timeout)
    }
    const cancel = () => { remove(); reject(new CameraAgentError('ABORTED')) }
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.contentWindow ||
          event.data !== 'dreamloom-stage-renderer-ready') return
      const renderer = frame.contentWindow?.dreamloomStageRenderer
      if (!renderer) return
      loadedDocument = frame.contentDocument
      remove()
      resolve(renderer)
    }
    const timeout = setTimeout(() => { remove(); reject(new CameraAgentError('EDITOR_UNAVAILABLE')) }, 15_000)
    window.addEventListener('message', receive)
    signal.addEventListener('abort', cancel, { once: true })
    if (signal.aborted) cancel()
  })
  document.body.append(frame)
  return {
    ready,
    available: () => frame.isConnected && !!loadedDocument && frame.contentDocument === loadedDocument,
    dispose: () => frame.remove(),
  }
}

export function createIsolatedStageRenderer(config: Omit<StageRendererConfig, 'captureOnly'>) {
  let previewFrame: ReturnType<typeof createStageRendererFrame> | undefined

  function dispose() {
    previewFrame?.dispose()
    previewFrame = undefined
  }

  async function capture<Result>(snapshot: unknown, signal: AbortSignal, run: (renderer: StageRenderer) => Promise<Result>) {
    assertCameraAgentActive(signal)
    try {
      const existing = previewFrame
      const frame = existing ?? createStageRendererFrame(signal)
      previewFrame = frame
      const renderer = await frame.ready
      if (existing) {
        await abortable(renderer.applySceneState(snapshot), signal)
      } else {
        await abortable(renderer.initialize({ ...config, captureOnly: true }, snapshot), signal)
      }
      assertCameraAgentActive(signal)
      return structuredClone(await abortable(run(renderer), signal))
    } catch (error) {
      dispose()
      throw error
    }
  }

  return {
    preview(snapshot: unknown, camera: StagePreviewCamera, timesMs: number[], signal: AbortSignal) {
      return capture(snapshot, signal, (renderer) => renderer.preview(camera, timesMs, signal))
    },
    sampleObjects(snapshot: unknown, timeSeconds: number, signal: AbortSignal) {
      return capture(snapshot, signal, (renderer) => renderer.sampleObjects(timeSeconds, signal))
    },
    async export(snapshot: unknown, command: CameraExportCommand, signal: AbortSignal) {
      assertCameraAgentActive(signal)
      const frame = createStageRendererFrame(signal)
      const remove = () => frame.dispose()
      signal.addEventListener('abort', remove, { once: true })
      try {
        const renderer = await frame.ready
        await abortable(renderer.initialize({ ...config, captureOnly: false }, snapshot), signal)
        assertCameraAgentActive(signal)
        return structuredClone(await abortable(renderer.export(command, signal), signal))
      } finally {
        signal.removeEventListener('abort', remove)
        remove()
      }
    },
    dispose,
  }
}

// IK requires the mounted bone rig. Solve in a disposable, unsaved scene so
// neither the playhead nor the pose tool in a collaborator's UI is disturbed.
// Only the resulting pose key can be sent through the host's edit delegation.
export async function isolatedPose(
  dramaId: string, sceneId: string, snapshot: unknown, command: Parameters<StageRenderer['pose']>[0], signal: AbortSignal,
) {
  assertCameraAgentActive(signal)
  const frame = createStageRendererFrame(signal)
  try {
    const renderer = await frame.ready
    await abortable(renderer.initialize({
      projectId: 'stage:' + sceneId, dramaId, libraryBaseUrl: appConfig.apiBase.replace(/\/api\/?$/, ''), captureOnly: false,
    }, snapshot), signal)
    return structuredClone(await abortable(renderer.pose(command, signal), signal))
  } finally {
    frame.dispose()
  }
}
