import { VideoGenError } from '../errors.js'
import { clampDuration, mapResolution, MINIMAX_VIDEO_RESOLUTIONS, nearestAspectRatio } from '../map.js'
import { MINIMAX_VIDEO_MODELS } from '../models.js'
import type {
  VideoGenCapabilities,
  VideoGenMediaConstraint,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResult,
} from '../types.js'

const dimensions: VideoGenMediaConstraint = {
  minWidth: 256, maxWidth: 5760, minHeight: 256, maxHeight: 5760,
  minAspectRatio: 0.4, maxAspectRatio: 2.5,
}

const clipDuration: VideoGenMediaConstraint = { minDurationSec: 2, maxDurationSec: 15, maxTotalDurationSec: 15 }

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9'],
  durationRange: [4, 15],
  resolutions: ['480p', '768p', '2k'],
  maxFrames: 2,
  frameInput: 'url',
  maxReferenceImages: 9,
  maxReferenceVideos: 3,
  maxReferenceAudios: 3,
  maxTotalImages: 9,
  maxTotalReferences: 15,
  referenceImageConstraint: {
    ...dimensions, maxBytes: 30_000_000, mimeTypes: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/heic', 'image/heif'],
  },
  referenceVideoConstraint: {
    ...dimensions, ...clipDuration, maxBytes: 50_000_000, mimeTypes: ['video/mp4', 'video/quicktime'],
    minFrameRate: 23.976, maxFrameRate: 60,
  },
  referenceAudioConstraint: {
    ...clipDuration, maxBytes: 15_000_000, mimeTypes: ['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp3'],
  },
  supports: { seed: false, negativePrompt: false, watermark: false, audio: true, cameraFixed: false, lastFrame: true, keyframes: false },
  execution: 'async',
}

export type MiniMaxVideoProviderConfig = {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://api.minimax.io'

const FAST_CAPABILITIES: VideoGenCapabilities = { ...CAPABILITIES, resolutions: ['480p', '768p'] }

function capabilitiesFor(model: string): VideoGenCapabilities {
  return model === MINIMAX_VIDEO_MODELS[0].id ? CAPABILITIES : FAST_CAPABILITIES
}

function requiredUrl(url: string | undefined): string {
  if (!url) {
    throw new VideoGenError(
      'PROVIDER_ERROR',
      'minimax reference media requires reachable URLs: set VIDEO_GEN_PUBLIC_BASE_URL (or IMAGE_GEN_PUBLIC_BASE_URL) to a public address of this server',
    )
  }
  return url
}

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
 * Frames, reference images, video and audio travel as public URLs.
 */
export function createMiniMaxVideoProvider(config: MiniMaxVideoProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? MINIMAX_VIDEO_MODELS[0].id

  const headers = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
  })

  return {
    id: 'minimax-video',
    defaultModel,
    models: MINIMAX_VIDEO_MODELS,
    capabilities: capabilitiesFor(defaultModel),
    capabilitiesFor: (model = defaultModel) => capabilitiesFor(model),

    async generate(request): Promise<VideoGenResult> {
      const model = request.model ?? defaultModel
      const caps = capabilitiesFor(model)
      const first = request.firstFrame || request.frameUrls?.first ? requiredUrl(request.frameUrls?.first) : undefined
      const last = request.lastFrame || request.frameUrls?.last ? requiredUrl(request.frameUrls?.last) : undefined
      const references = [
        ...(request.referenceImageUrls ?? []).map((url) => ({ type: 'image_url', role: 'reference_image', url })),
        ...(request.referenceVideos ?? []).map(({ url }) => ({ type: 'video_url', role: 'reference_video', url: requiredUrl(url) })),
        ...(request.referenceAudios ?? []).map(({ url }) => ({ type: 'audio_url', role: 'reference_audio', url: requiredUrl(url) })),
      ]
      const content = [
        { type: 'text', text: request.prompt },
        ...(first ? [{ type: 'image_url', url: first, role: 'first_frame' }] : []),
        ...(last ? [{ type: 'image_url', url: last, role: 'last_frame' }] : []),
        ...references,
      ]
      const adaptiveReferences = references.length > 0 && request.aspectRatio === 'adaptive' && model !== 'MiniMax-H3-Lite'
      const body: Record<string, unknown> = {
        model,
        content,
        resolution: mapResolution(request.resolution, MINIMAX_VIDEO_RESOLUTIONS),
        duration: clampDuration(request.durationSec, caps.durationRange),
        ratio: first || last || adaptiveReferences ? 'adaptive' : nearestAspectRatio(request.aspectRatio, caps.aspectRatios),
        ...(typeof request.options.audio === 'boolean' ? { generate_audio: request.options.audio } : {}),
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
