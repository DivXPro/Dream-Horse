import type {
  CameraStudioDesktop,
  CameraStudioExport,
  StillExportArgs,
  StillExportResult,
  VideoExportArgs,
  VideoExportResult,
} from '@dreamerbird/camera-studio'
import { CameraAgentError } from '@dreamloom/script-core'
import type { CameraIpc } from '../../../desktop/src/camera-protocol.js'
import { UiError } from '../i18n/ui-error.js'

declare global {
  interface Window {
    dreamloomCamera?: CameraIpc
  }
}
export const CAMERA_CATALOG_URL = '/camera-studio-catalog/'

export function studioLocale(locale: string): string {
  return locale.toLowerCase().startsWith('zh') ? 'zh-CN' : locale
}

function exportOutput(result: unknown, type: 'captureStill' | 'startVideo'): CameraStudioExport {
  if (!result || typeof result !== 'object' || !('blob' in result) || !(result.blob instanceof Blob)) {
    throw new Error('Camera Studio export has no file')
  }
  return type === 'captureStill'
    ? { ...result as StillExportResult, kind: 'image' }
    : { ...result as VideoExportResult, kind: 'video' }
}

export type CameraExportCommand =
  | { type: 'captureStill'; args?: StillExportArgs }
  | { type: 'startVideo'; args?: VideoExportArgs }

export function assertCameraAgentActive(signal?: AbortSignal) {
  if (signal?.aborted) throw new CameraAgentError('ABORTED')
}

export async function renderCameraExport(
  editor: Pick<CameraStudioDesktop, 'api'>,
  command: CameraExportCommand,
  signal?: AbortSignal,
): Promise<CameraStudioExport> {
  assertCameraAgentActive(signal)
  const api = editor.api
  if (!api) throw new Error('Camera Studio scene is not ready')
  const { jobId } = command.type === 'captureStill'
    ? await api.exports.captureStill(command.args)
    : await api.exports.startVideo(command.args)
  return exportOutput(await waitForCameraJob(editor, api, jobId, signal), command.type)
}

export async function waitForCameraJob(
  editor: Pick<CameraStudioDesktop, 'api'>,
  api: NonNullable<CameraStudioDesktop['api']>,
  jobId: string,
  signal?: AbortSignal,
) {
  const cancel = () => {
    if (editor.api === api) void api.jobs.cancel({ jobId }).catch(() => {})
  }
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    if (signal?.aborted) cancel()
    while (editor.api === api) {
      assertCameraAgentActive(signal)
      const job = await api.jobs.get({ jobId })
      assertCameraAgentActive(signal)
      if (job.state === 'succeeded') return job.result
      if (job.state === 'failed' || job.state === 'cancelled') {
        throw job.error ?? new UiError('stage.operationFailed')
      }
      await new Promise((resolve) => setTimeout(resolve, 120))
    }
    throw new Error('Camera Studio scene was closed during export')
  } catch (cause) {
    assertCameraAgentActive(signal)
    throw cause
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}
