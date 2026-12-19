import { VideoGenError } from '../errors.js'
import { clampDuration, mapResolution, nearestAspectRatio, PIXVERSE_RESOLUTIONS } from '../map.js'
import { PIXVERSE_VIDEO_MODELS } from '../models.js'
import type {
  VideoGenCapabilities,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResult,
} from '../types.js'

const ASPECT_RATIOS = ['16:9', '9:16', '4:3', '3:4', '1:1', '2:3', '3:2', '21:9'] as const

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: [...ASPECT_RATIOS],
  durationRange: [3, 60],
  resolutions: ['480p', '720p', '1080p', '2k'],
  maxFrames: 2,
  frameInput: 'url',
  supports: {
    seed: true,
    negativePrompt: false,
    watermark: false,
    audio: true,
    cameraFixed: false,
    lastFrame: true,
    keyframes: true,
  },
  execution: 'async',
  maxKeyframes: 2,
}

export type PixVerseProviderConfig = {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://app-api.pixverse.ai'
const MAX_URL_LENGTH = 2048

function validatePublicUrl(value: string, field: string): string {
  if (value.length > MAX_URL_LENGTH) {
    throw new VideoGenError('PROVIDER_ERROR', `pixverse ${field} URL exceeds ${MAX_URL_LENGTH} bytes`)
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new VideoGenError('PROVIDER_ERROR', `pixverse ${field} must be a public HTTP(S) URL`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new VideoGenError('PROVIDER_ERROR', `pixverse ${field} must be a public HTTP(S) URL`)
  }
  const port = parsed.port
  if (port !== '' && port !== '80' && port !== '443') {
    throw new VideoGenError('PROVIDER_ERROR', `pixverse ${field} URL must use port 80 or 443`)
  }
  if (!parsed.hostname) {
    throw new VideoGenError('PROVIDER_ERROR', `pixverse ${field} must be a public HTTP(S) URL`)
  }
  return value
}

type SubmitResponse = {
  ErrCode?: number
  ErrMsg?: string
  Resp?: { video_id?: number | string; credits?: number }
}

type TaskResponse = {
  ErrCode?: number
  ErrMsg?: string
  Resp?: {
    id?: number | string
    status?: number
    url?: string
    duration?: number
    output_video_duration?: number
  }
}

/**
 * PixVerse V7 via the official PixVerse OpenAPI.
 *
 * Lifecycle: POST /openapi/v2/video/{text|img|transition}/generate returns
 * Resp.video_id, then poll GET /openapi/v2/video/result/{video_id}.
 * Status 5 = generating, 1 = completed (Resp.url), 7/8 = failed.
 */
export function createPixVerseProvider(config: PixVerseProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? PIXVERSE_VIDEO_MODELS[0].id

  const headers = () => ({
    'content-type': 'application/json',
    'api-key': config.apiKey,
  })

  function commonBody(request: VideoGenRequest, quality: string): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: request.model ?? defaultModel,
      duration: clampDuration(request.durationSec, CAPABILITIES.durationRange),
      quality,
    }
    if (request.prompt) body['prompt'] = request.prompt
    if (typeof request.options.audio === 'boolean') body['generate_audio_switch'] = request.options.audio
    if (request.seed !== undefined) body['seed'] = request.seed
    return body
  }

  return {
    id: 'pixverse',
    defaultModel,
    models: PIXVERSE_VIDEO_MODELS,
    capabilities: CAPABILITIES,

    async generate(request): Promise<VideoGenResult> {
      if (
        (request.referenceImages?.length ?? 0) > 0 ||
        (request.referenceImageUrls?.length ?? 0) > 0 ||
        (request.referenceVideos?.length ?? 0) > 0 ||
        (request.referenceAudios?.length ?? 0) > 0
      ) {
        throw new VideoGenError('PROVIDER_ERROR', 'pixverse does not accept reference images, videos or audio')
      }
      const quality = mapResolution(request.resolution, PIXVERSE_RESOLUTIONS)
      const keyframeUrls = request.keyframeUrls ?? []
      const firstUrl = request.frameUrls?.first ?? keyframeUrls[0]
      const lastUrl = request.frameUrls?.last ?? (keyframeUrls.length > 1 ? keyframeUrls[keyframeUrls.length - 1] : undefined)
      if (request.mode === 'image_to_video' && !firstUrl) {
        throw new VideoGenError('PROVIDER_ERROR', 'pixverse image-to-video requires a public first-frame URL')
      }
      if ((request.lastFrame || request.frameUrls?.last) && !firstUrl) {
        throw new VideoGenError('PROVIDER_ERROR', 'pixverse requires a first frame when a last frame is supplied')
      }
      if ((request.lastFrame || request.frameUrls?.last) && !lastUrl) {
        throw new VideoGenError('PROVIDER_ERROR', 'pixverse last frame requires a reachable URL')
      }
      let endpoint: string
      let body: Record<string, unknown>
      if (firstUrl && lastUrl) {
        endpoint = '/openapi/v2/video/transition/generate'
        body = {
          ...commonBody(request, quality),
          first_frame_img_url: validatePublicUrl(firstUrl, 'first frame'),
          last_frame_img_url: validatePublicUrl(lastUrl, 'last frame'),
        }
      } else if (firstUrl) {
        endpoint = '/openapi/v2/video/img/generate'
        body = {
          ...commonBody(request, quality),
          img_url: validatePublicUrl(firstUrl, 'first frame'),
        }
      } else {
        endpoint = '/openapi/v2/video/text/generate'
        body = {
          ...commonBody(request, quality),
          prompt: request.prompt,
          aspect_ratio:
            request.aspectRatio === 'adaptive'
              ? '16:9'
              : nearestAspectRatio(request.aspectRatio, [...ASPECT_RATIOS]),
        }
      }
      const res = await fetchFn(`${base}${endpoint}`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
      })
      const json = (await res.json().catch(() => ({}))) as SubmitResponse
      const videoId = json.Resp?.video_id
      if (!res.ok || json.ErrCode !== 0 || videoId === undefined) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `pixverse submit ${res.status}: ${json.ErrCode ?? ''} ${json.ErrMsg ?? res.statusText}`.trim(),
        )
      }
      return { kind: 'pending', providerTaskId: String(videoId) }
    },

    async checkTask(providerTaskId): Promise<VideoGenResult> {
      const res = await fetchFn(`${base}/openapi/v2/video/result/${encodeURIComponent(providerTaskId)}`, {
        headers: headers(),
      })
      const json = (await res.json().catch(() => ({}))) as TaskResponse
      if (!res.ok || json.ErrCode !== 0) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `pixverse poll ${res.status}: ${json.ErrCode ?? ''} ${json.ErrMsg ?? res.statusText}`.trim(),
        )
      }
      const status = Number(json.Resp?.status)
      if (status === 1) {
        const url = json.Resp?.url
        if (!url) throw new VideoGenError('PROVIDER_ERROR', 'pixverse task succeeded but returned no video url')
        const response = await fetchFn(url)
        if (!response.ok) throw new VideoGenError('PROVIDER_ERROR', `pixverse result download failed (${response.status})`)
        const mimeType = response.headers.get('content-type') ?? 'video/mp4'
        const seconds = json.Resp?.output_video_duration ?? json.Resp?.duration
        const durationMs = typeof seconds === 'number' && seconds > 0 ? Math.round(seconds * 1000) : undefined
        return {
          kind: 'completed',
          videos: [{ data: Buffer.from(await response.arrayBuffer()), mimeType, ...(durationMs ? { durationMs } : {}) }],
        }
      }
      if (status === 7 || status === 8) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `pixverse task failed (status ${status}): ${json.ErrMsg ?? ''}`.trim(),
        )
      }
      return { kind: 'pending', providerTaskId }
    },
  }
}
