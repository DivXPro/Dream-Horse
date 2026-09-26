import { VideoGenError } from '../errors.js'
import { clampDuration, KLING_VIDEO_RESOLUTIONS, mapResolution, nearestAspectRatio } from '../map.js'
import type {
  VideoGenCapabilities,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResult,
} from '../types.js'

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '9:16', '1:1'],
  durationRange: [3, 15],
  resolutions: ['720p', '1080p', '4k'],
  maxFrames: 2,
  frameInput: 'url',
  supports: { seed: false, negativePrompt: true, watermark: true, audio: true, cameraFixed: false, lastFrame: true, keyframes: false },
  execution: 'async',
}

export type KlingVideoProviderConfig = {
  apiKey: string
  /**
   * Base URL of the 阿里云百炼 endpoint including the workspace-prefixed
   * host, e.g. https://<workspaceId>.cn-beijing.maas.aliyuncs.com.
   */
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://dashscope.aliyuncs.com'

type TaskSubmitResponse = {
  output?: { task_id?: string }
  code?: string
  message?: string
}

type TaskPollResponse = {
  output?: {
    task_status?: string
    video_url?: string
    usage?: { duration?: number }
  }
  code?: string
  message?: string
}

/**
 * 可灵 Kling video via 阿里云百炼 (DashScope async task pattern), same
 * host/headers as the image adapter. The official api.klingai.com JWT path is
 * intentionally not implemented.
 *
 * Lifecycle:
 *   POST {base}/api/v1/services/aigc/video-generation/video-synthesis
 *     (header X-DashScope-Async: enable)  →  output.task_id
 *   GET  {base}/api/v1/tasks/{task_id}  →  output.task_status and, on
 *     SUCCEEDED, output.video_url (valid 30 days; downloaded immediately).
 *
 * Reference frames are URL-only (input.media[].url with type
 * 'first_frame'/'last_frame'): they come from request.frameUrls — see the
 * image adapter for the same IMAGE_GEN_PUBLIC_BASE_URL constraint. Note the
 * turbo model does not support negative_prompt or last_frame.
 */
export function createKlingVideoProvider(config: KlingVideoProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? 'kling/kling-v3-video-generation'

  const headers = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
  })

  return {
    id: 'kling-video',
    capabilities: CAPABILITIES,

    async generate(request): Promise<VideoGenResult> {
      const model = request.model ?? defaultModel
      const isTurbo = model.includes('turbo')
      const hasFrames = request.firstFrame || request.lastFrame
      if (hasFrames && (!request.frameUrls || (!request.frameUrls.first && !request.frameUrls.last))) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          'kling reference frames require reachable URLs: set VIDEO_GEN_PUBLIC_BASE_URL (or IMAGE_GEN_PUBLIC_BASE_URL) to a public address of this server',
        )
      }
      const urls = request.frameUrls ?? {}
      const media: Record<string, unknown>[] = []
      if (request.firstFrame && urls.first) media.push({ type: 'first_frame', url: urls.first })
      if (request.lastFrame && urls.last && !isTurbo) media.push({ type: 'last_frame', url: urls.last })
      const input: Record<string, unknown> = { prompt: request.prompt }
      if (request.options.negativePrompt && !isTurbo) input['negative_prompt'] = request.options.negativePrompt
      if (media.length > 0) input['media'] = media
      const parameters: Record<string, unknown> = {
        mode: mapResolution(request.resolution, KLING_VIDEO_RESOLUTIONS),
        aspect_ratio: nearestAspectRatio(request.aspectRatio, CAPABILITIES.aspectRatios),
        duration: clampDuration(request.durationSec, CAPABILITIES.durationRange),
        watermark: request.options.watermark ?? false,
        audio: request.options.audio ?? isTurbo,
      }
      const res = await fetchFn(`${base}/api/v1/services/aigc/video-generation/video-synthesis`, {
        method: 'POST',
        headers: { ...headers(), 'x-dashscope-async': 'enable' },
        body: JSON.stringify({ model, input, parameters }),
      })
      const json = (await res.json()) as TaskSubmitResponse
      const taskId = json.output?.task_id
      if (!res.ok || !taskId) {
        throw new VideoGenError('PROVIDER_ERROR', `kling video submit ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}`)
      }
      return { kind: 'pending', providerTaskId: taskId }
    },

    async checkTask(providerTaskId): Promise<VideoGenResult> {
      const res = await fetchFn(`${base}/api/v1/tasks/${encodeURIComponent(providerTaskId)}`, {
        headers: headers(),
      })
      const json = (await res.json()) as TaskPollResponse
      if (!res.ok) throw new VideoGenError('PROVIDER_ERROR', `kling video poll ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}`)
      const status = json.output?.task_status
      if (status === 'SUCCEEDED') {
        const url = json.output?.video_url
        if (!url) throw new VideoGenError('PROVIDER_ERROR', 'kling video task succeeded but returned no video_url')
        // Result URL is time-limited — download immediately.
        const r = await fetchFn(url)
        if (!r.ok) throw new VideoGenError('PROVIDER_ERROR', `kling video result download failed (${r.status})`)
        const mimeType = r.headers.get('content-type') ?? 'video/mp4'
        const durationMs = typeof json.output?.usage?.duration === 'number' ? json.output.usage.duration * 1000 : undefined
        return {
          kind: 'completed',
          videos: [{ data: Buffer.from(await r.arrayBuffer()), mimeType, ...(durationMs ? { durationMs } : {}) }],
        }
      }
      if (status === 'FAILED' || status === 'CANCELED' || status === 'UNKNOWN') {
        throw new VideoGenError('PROVIDER_ERROR', `kling video task ${status}: ${json.code ?? ''} ${json.message ?? ''}`.trim())
      }
      // PENDING / RUNNING
      return { kind: 'pending', providerTaskId }
    },
  }
}
