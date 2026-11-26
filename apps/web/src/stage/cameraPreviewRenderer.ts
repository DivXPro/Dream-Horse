import { CameraAgentError, cameraPreviewLimits } from '@dreamloom/script-core'
import { assertCameraAgentActive } from './desktopCamera.js'

export async function renderCameraPreviewFrame(cameraKey: string, timeMs: number, signal: AbortSignal) {
  // Camera Studio 1.4.3's public export jobs retain their Blob for the life of
  // the scene. Use the same renderer directly so read-only previews have no job
  // record. Replace this adapter when the SDK exposes a releasable frame API.
  const { getSceneExportController } = await import('../../node_modules/@dreamerbird/camera-studio/dist/agent/runtime/exportRuntime.js')
  const renderer = getSceneExportController()
  if (!renderer || !renderer.hasCamera(cameraKey)) throw new CameraAgentError('PREVIEW_UNAVAILABLE')
  const deadline = performance.now() + 1_000
  // The renderer clears its busy flag through React after a frame completes.
  while (renderer.isExporting()) {
    assertCameraAgentActive(signal)
    if (performance.now() >= deadline) throw new CameraAgentError('PREVIEW_UNAVAILABLE')
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  assertCameraAgentActive(signal)
  const { width, height, bytesPerFrame } = cameraPreviewLimits
  const frame = await renderer.captureStill({ cameraKey, timeMs, signal, output: { width, height } })
  if (frame.mimeType !== 'image/png' || frame.blob.size > bytesPerFrame) throw new CameraAgentError('PREVIEW_UNAVAILABLE')
  return { timeMs: frame.timeMs, data: await frame.blob.arrayBuffer() }
}
