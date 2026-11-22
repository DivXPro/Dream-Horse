import { UiError } from '@/i18n/ui-error.js'
import { getImageJob } from './api.js'
import type { ImageGenJobDto } from './api.js'

/** 等待生图任务到达终态；GET 会推进服务端的异步 provider 轮询。 */
export async function waitForImageJob(
  config: { baseUrl: string; dramaId: string; fetchFn?: typeof fetch },
  initialJob: ImageGenJobDto,
  pollMs = 2000,
): Promise<ImageGenJobDto> {
  let job = initialJob
  while (job.status === 'queued' || job.status === 'running' || job.status === 'finalizing') {
    job = await getImageJob(config.baseUrl, config.dramaId, job.id, config.fetchFn ?? fetch)
    if (job.status === 'queued' || job.status === 'running' || job.status === 'finalizing') {
      await new Promise((resolve) => setTimeout(resolve, pollMs))
    }
  }
  if (job.status === 'failed') {
    // 服务端带原文 message 时逐字透传(errorText 对普通 Error 直取 message);
    // 缺 message 时的兜底文案走语言包,跟随当前 UI 语言。
    if (job.error?.message) throw new Error(job.error.message)
    throw new UiError('media.imageJobFailed')
  }
  return job
}
