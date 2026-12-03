import { CameraAgentError, cameraPreviewLimits } from '@dreamloom/script-core'
import { cameraPreviewCaptureSize, type CameraPreviewView } from '@dreamloom/script-core/camera-agent'
import type { CameraStudioDesktop, StillExportResult } from '@dreamerbird/camera-studio'
import { assertCameraAgentActive, waitForCameraJob } from './desktopCamera.js'

export type StagePreviewCamera = { key: string } | { view: CameraPreviewView }

export async function renderCameraPreviewFrames(
  editor: Pick<CameraStudioDesktop, 'api'>,
  camera: StagePreviewCamera,
  timesMs: number[],
  signal: AbortSignal,
) {
  const api = editor.api
  if (!api) throw new CameraAgentError('PREVIEW_UNAVAILABLE')
  const { bytesPerFrame } = cameraPreviewLimits
  let reference: { key: string } | { taskId: string }
  if ('key' in camera) {
    reference = camera
  } else {
    const { position, target, fov } = camera.view
    reference = await api.exports.createCaptureTask({ camera: { position, target, ...(fov !== undefined && { fov }) } })
  }
  try {
    const frames = []
    for (const timeMs of timesMs) {
      assertCameraAgentActive(signal)
      const { jobId } = await api.exports.captureFrame({ camera: reference, timeMs, output: cameraPreviewCaptureSize })
      const frame = await waitForCameraJob(editor, api, jobId, signal) as StillExportResult | undefined
      if (frame?.mimeType !== 'image/png' || frame.blob.size > bytesPerFrame) {
        throw new CameraAgentError('PREVIEW_UNAVAILABLE')
      }
      frames.push({ timeMs: frame.timeMs, data: await frame.blob.arrayBuffer() })
    }
    return frames
  } finally {
    if ('taskId' in reference) await api.exports.releaseCaptureTask(reference).catch(() => {})
  }
}
