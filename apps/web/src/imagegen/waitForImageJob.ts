import { getImageJob } from './api.js'
import type { ImageGenJobDto } from './api.js'

/** 等待生图任务到达终态；GET 会推进服务端的异步 provider 轮询。 */
export async function waitForImageJob(
  config: { baseUrl: string; dramaId: string; fetchFn?: typeof fetch },
  initialJob: ImageGenJobDto,
  pollMs = 2000,
): Promise<ImageGenJobDto> {
  let job = initialJob
  while (job.status === 'queued' || job.status === 'running') {
    await new Promise((resolve) => setTimeout(resolve, pollMs))
    job = await getImageJob(config.baseUrl, config.dramaId, job.id, config.fetchFn ?? fetch)
  }
  if (job.status === 'failed') {
    throw new Error(job.error?.message ?? '图片生成失败')
  }
  return job
}
