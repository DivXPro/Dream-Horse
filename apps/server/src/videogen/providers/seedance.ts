import { VideoGenError } from '../errors.js'
import { clampDuration } from '../map.js'
import type {
  VideoGenCapabilities,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResult,
} from '../types.js'

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
  durationRange: [4, 15],
  resolutions: ['480p', '720p', '1080p', '4k'],
  maxFrames: 2,
  frameInput: 'url',
  supports: { seed: true, negativePrompt: false, watermark: true, audio: true, cameraFixed: true, lastFrame: true, keyframes: false },
  execution: 'async',
}

export type SeedanceProviderConfig = {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://ark.cn-beijing.volces.com'

type TaskCreateResponse = {
  id?: string
  error?: { code?: string; message?: string }
}

type TaskGetResponse = {
  status?: string
  content?: { video_url?: string }
  error?: { code?: string; message?: string }
  usage?: { duration?: number }
}

/**
 * 字节 Seedance via 火山方舟 (Ark content-generation tasks).
 *
 * Lifecycle: POST {base}/api/v3/contents/generations/tasks → `{ id }` (cgt-…),
 * then poll GET {base}/api/v3/contents/generations/tasks/{id} until
 * status = succeeded (result at content.video_url, time-limited — downloaded
 * immediately) or failed/cancelled.
 *
 * Reference frames travel as public URLs only (content[] items with
 * role 'first_frame'/'last_frame'); they come from request.frameUrls, which
 * the service builds from VIDEO_GEN_PUBLIC_BASE_URL — a local/NAT deployment
 * cannot serve them and gets a clear error naming that env var.
 */
export function createSeedanceVideoProvider(config: SeedanceProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? 'doubao-seedance-2-5-260628'

  const headers = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
  })

  function frameUrls(request: VideoGenRequest): { first?: string; last?: string } {
    const hasFrames = request.firstFrame || request.lastFrame
    if (hasFrames && (!request.frameUrls || (!request.frameUrls.first && !request.frameUrls.last))) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        'seedance reference frames require reachable URLs: set VIDEO_GEN_PUBLIC_BASE_URL (or IMAGE_GEN_PUBLIC_BASE_URL) to a public address of this server',
      )
    }
    return request.frameUrls ?? {}
  }

  return {
    id: 'seedance',
    capabilities: CAPABILITIES,

    async generate(request): Promise<VideoGenResult> {
      const urls = frameUrls(request)
      const content: Record<string, unknown>[] = [{ type: 'text', text: request.prompt }]
      if (request.firstFrame && urls.first) {
        content.push({ type: 'image_url', image_url: { url: urls.first }, role: 'first_frame' })
      }
      if (request.lastFrame && urls.last && CAPABILITIES.supports.lastFrame) {
        content.push({ type: 'image_url', image_url: { url: urls.last }, role: 'last_frame' })
      }
      const body: Record<string, unknown> = {
        model: request.model ?? defaultModel,
        content,
        ratio: CAPABILITIES.aspectRatios.includes(request.aspectRatio) ? request.aspectRatio : '16:9',
        duration: clampDuration(request.durationSec, CAPABILITIES.durationRange),
        resolution: request.resolution,
        generate_audio: request.options.audio ?? false,
        watermark: request.options.watermark ?? false,
        camera_fixed: request.options.cameraFixed ?? false,
      }
      if (request.seed !== undefined) body['seed'] = request.seed
      const res = await fetchFn(`${base}/api/v3/contents/generations/tasks`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
      })
      const json = (await res.json()) as TaskCreateResponse
      if (!res.ok || !json.id) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `seedance submit ${res.status}: ${json.error?.code ?? ''} ${json.error?.message ?? res.statusText}`.trim(),
        )
      }
      return { kind: 'pending', providerTaskId: json.id }
    },

    async checkTask(providerTaskId): Promise<VideoGenResult> {
      const res = await fetchFn(`${base}/api/v3/contents/generations/tasks/${encodeURIComponent(providerTaskId)}`, {
        headers: headers(),
      })
      const json = (await res.json()) as TaskGetResponse
      if (!res.ok) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `seedance poll ${res.status}: ${json.error?.code ?? ''} ${json.error?.message ?? res.statusText}`.trim(),
        )
      }
      const status = json.status
      if (status === 'succeeded') {
        const url = json.content?.video_url
        if (!url) throw new VideoGenError('PROVIDER_ERROR', 'seedance task succeeded but returned no video_url')
        // Result URL is time-limited — download immediately.
        const r = await fetchFn(url)
        if (!r.ok) throw new VideoGenError('PROVIDER_ERROR', `seedance result download failed (${r.status})`)
        const mimeType = r.headers.get('content-type') ?? 'video/mp4'
        const durationMs = typeof json.usage?.duration === 'number' ? json.usage.duration * 1000 : undefined
        return {
          kind: 'completed',
          videos: [{ data: Buffer.from(await r.arrayBuffer()), mimeType, ...(durationMs ? { durationMs } : {}) }],
        }
      }
      if (status === 'failed' || status === 'cancelled') {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `seedance task ${status}: ${json.error?.code ?? ''} ${json.error?.message ?? ''}`.trim(),
        )
      }
      // queued / running
      return { kind: 'pending', providerTaskId }
    },
  }
}
