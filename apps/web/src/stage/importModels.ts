import type { CameraStudioApi } from '@dreamerbird/camera-studio'
import { UiError } from '../i18n/ui-error.js'

export async function importModels(api: CameraStudioApi, files: File[]): Promise<void> {
  const { jobId } = await api.assets.importModels({ files })
  for (;;) {
    const job = await api.jobs.get({ jobId })
    if (job.state === 'succeeded') return
    if (job.state === 'failed' || job.state === 'cancelled') {
      throw job.error ?? new UiError('stage.editor.modelImportIncomplete')
    }
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
}
