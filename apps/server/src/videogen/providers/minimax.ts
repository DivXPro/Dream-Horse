import { VideoGenError } from '../errors.js'
import { clampDuration, mapResolution, MINIMAX_VIDEO_RESOLUTIONS, nearestAspectRatio } from '../map.js'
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
  resolutions: ['480p', '720p', '1080p'],
  maxFrames: 2,
  frameInput: 'url',
  supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: true, keyframes: false },
  execution: 'async',
}

export type MiniMaxVideoProviderConfig = {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://api.minimax.io'

type TaskCreateResponse = {
  task_id?: string
  error?: { type?: string; message?: string }
}

type TaskQueryResponse = {
  task?: {
    id?: string
    status?: string
    content?: { url?: string }
    duration?: number
    error?: { code?: string; message?: string }
  }
  error?: { type?: string; message?: string }
}

/**
 * MiniMax Hailuo video (v2 API).
 *
 * Lifecycle: POST {base}/v2/video_generation → `{ task_id }`, then poll
 * GET {base}/v2/query/video_generation/{task_id} until task.status =
 * succeeded (result at task.content.url, a time-limited download URL —
 * downloaded immediately) or failed/cancelled. Tasks are only queryable for
 * 7 days.
 *
 * Reference frames travel as public URLs only (content[] items with
 * role 'first_frame'/'last_frame'/'reference_image'); they come from
 * request.frameUrls — a local/NAT deployment cannot serve them and gets a
 * clear error naming VIDEO_GEN_PUBLIC_BASE_URL. i2v ratio is best left
 * 'adaptive' (provider derives it from the frame).
 */
export function createMiniMaxVideoProvider(config: MiniMaxVideoProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? 'MiniMax-H3'

  const headers = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
  })

  return {
    id: 'minimax-video',
    defaultModel,
    capabilities: CAPABILITIES,

    async generate(request): Promise<VideoGenResult> {
      const hasFrames = request.firstFrame || request.lastFrame
      if (hasFrames && (!request.frameUrls || (!request.frameUrls.first && !request.frameUrls.last))) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          'minimax reference frames require reachable URLs: set VIDEO_GEN_PUBLIC_BASE_URL (or IMAGE_GEN_PUBLIC_BASE_URL) to a public address of this server',
        )
      }
      const urls = request.frameUrls ?? {}
      const content: Record<string, unknown>[] = [{ type: 'text', text: request.prompt }]
      if (request.firstFrame && urls.first) content.push({ type: 'image_url', url: urls.first, role: 'first_frame' })
      if (request.lastFrame && urls.last) content.push({ type: 'image_url', url: urls.last, role: 'last_frame' })
      const body: Record<string, unknown> = {
        model: request.model ?? defaultModel,
        content,
        resolution: mapResolution(request.resolution, MINIMAX_VIDEO_RESOLUTIONS),
        duration: clampDuration(request.durationSec, CAPABILITIES.durationRange),
        ratio: hasFrames
          ? 'adaptive'
          : nearestAspectRatio(request.aspectRatio, CAPABILITIES.aspectRatios),
      }
      const res = await fetchFn(`${base}/v2/video_generation`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
      })
      const json = (await res.json()) as TaskCreateResponse
      if (!res.ok || !json.task_id) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `minimax video submit ${res.status}: ${json.error?.message ?? res.statusText}`,
        )
      }
      return { kind: 'pending', providerTaskId: json.task_id }
    },

    async checkTask(providerTaskId): Promise<VideoGenResult> {
      const res = await fetchFn(`${base}/v2/query/video_generation/${encodeURIComponent(providerTaskId)}`, {
        headers: headers(),
      })
      const json = (await res.json()) as TaskQueryResponse
      if (!res.ok) {
        throw new VideoGenError('PROVIDER_ERROR', `minimax video poll ${res.status}: ${json.error?.message ?? res.statusText}`)
      }
      const status = json.task?.status
      if (status === 'succeeded') {
        const url = json.task?.content?.url
        if (!url) throw new VideoGenError('PROVIDER_ERROR', 'minimax video task succeeded but returned no content url')
        // Time-limited URL — download immediately.
        const r = await fetchFn(url)
        if (!r.ok) throw new VideoGenError('PROVIDER_ERROR', `minimax video result download failed (${r.status})`)
        const mimeType = r.headers.get('content-type') ?? 'video/mp4'
        const durationMs = typeof json.task?.duration === 'number' ? json.task.duration * 1000 : undefined
        return {
          kind: 'completed',
          videos: [{ data: Buffer.from(await r.arrayBuffer()), mimeType, ...(durationMs ? { durationMs } : {}) }],
        }
      }
      if (status === 'failed' || status === 'cancelled') {
        const err = json.task?.error
        throw new VideoGenError('PROVIDER_ERROR', `minimax video task ${status}: ${err?.code ?? ''} ${err?.message ?? ''}`.trim())
      }
      // queued / running
      return { kind: 'pending', providerTaskId }
    },
  }
}
