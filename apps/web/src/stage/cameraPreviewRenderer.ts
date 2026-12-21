import { CameraAgentError, cameraPreviewLimits } from '@dreamloom/script-core'
import { cameraPreviewCaptureSize, observationLimits, type ObservationQuality, type CameraPreviewView } from '@dreamloom/script-core/camera-agent'
import type { WorkbenchDesktop, StillExportResult } from '@dreamerbird/workbench'
import { assertCameraAgentActive, waitForCameraJob } from './desktopCamera.js'

export type StagePreviewCamera = { observe: string; quality?: ObservationQuality } | { key: string } | { view: CameraPreviewView }

export async function renderCameraPreviewFrames(
  editor: Pick<WorkbenchDesktop, 'api'>,
  camera: StagePreviewCamera,
  timesMs: number[],
  signal: AbortSignal,
) {
  const api = editor.api
  if (!api) throw new CameraAgentError('PREVIEW_UNAVAILABLE')
  const { bytesPerFrame } = 'observe' in camera ? observationLimits(camera.quality) : cameraPreviewLimits
  let reference: { observe: string } | { key: string } | { taskId: string }
  if ('observe' in camera) {
    reference = { observe: camera.observe }
  } else if ('key' in camera) {
    reference = camera
  } else {
    const { position, target, fov } = camera.view
    reference = await api.exports.createCaptureTask({ camera: { position, target, ...(fov !== undefined && { fov }) } })
  }
  try {
    const frames = []
    for (const timeMs of timesMs) {
      assertCameraAgentActive(signal)
      const { jobId } = await api.exports.captureFrame({
        camera: reference, timeMs,
        ...('observe' in camera
          ? { quality: camera.quality ?? 'standard', background: 'neutral' as const }
          : { output: cameraPreviewCaptureSize }),
      })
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
