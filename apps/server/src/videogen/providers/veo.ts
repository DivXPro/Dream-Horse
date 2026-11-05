import { VideoGenError } from '../errors.js'
import { mapResolution, nearestDuration, VEO_RESOLUTIONS } from '../map.js'
import type {
  VideoGenCapabilities,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResult,
} from '../types.js'

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '9:16'],
  durationRange: [4, 8],
  resolutions: ['720p', '1080p', '4k'],
  maxFrames: 2,
  frameInput: 'bytes',
  supports: { seed: true, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: true, keyframes: false },
  execution: 'async',
}

export type VeoProviderConfig = {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://generativelanguage.googleapis.com'

type OperationSubmitResponse = {
  name?: string
  error?: { code?: number; message?: string }
}

type OperationPollResponse = {
  name?: string
  done?: boolean
  error?: { code?: number; message?: string }
  response?: {
    generateVideoResponse?: {
      generatedSamples?: { video?: { uri?: string } }[]
    }
  }
}

/**
 * Google Veo 3.1 via the Gemini API long-running-operation pattern.
 *
 * Lifecycle:
 *   POST {base}/v1beta/models/{model}:predictLongRunning  →  { name } (the
 *     operation resource name, stored as providerTaskId)
 *   GET  {base}/v1beta/{operationName}  →  done →
 *     response.generateVideoResponse.generatedSamples[0].video.uri; the uri is
 *     downloaded with the same x-goog-api-key header (files live ~2 days, so
 *     download immediately).
 *
 * Frames travel as base64 inlineData (no public URL needed). Durations snap
 * to the discrete 4/6/8 set; >720p output forces 8s. Native audio is always
 * on — options.audio / negativePrompt / watermark are accepted by the
 * canonical request but ignored here (documented in capabilities.supports).
 */
export function createVeoProvider(config: VeoProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? 'veo-3.1-generate-preview'

  const headers = () => ({
    'content-type': 'application/json',
    'x-goog-api-key': config.apiKey,
  })

  function inlineFrame(frame: { mimeType: string; data: Buffer }) {
    return { inlineData: { mimeType: frame.mimeType, data: frame.data.toString('base64') } }
  }

  return {
    id: 'veo',
    defaultModel,
    capabilities: CAPABILITIES,

    async generate(request): Promise<VideoGenResult> {
      const model = request.model ?? defaultModel
      let durationSec = nearestDuration(request.durationSec, [4, 6, 8])
      const resolution = mapResolution(request.resolution, VEO_RESOLUTIONS)
      if (resolution !== '720p') durationSec = 8 // 1080p/4k require 8s
      const instance: Record<string, unknown> = { prompt: request.prompt }
      if (request.firstFrame) instance['image'] = inlineFrame(request.firstFrame)
      if (request.lastFrame && request.firstFrame) instance['lastFrame'] = inlineFrame(request.lastFrame)
      const parameters: Record<string, unknown> = {
        aspectRatio: CAPABILITIES.aspectRatios.includes(request.aspectRatio) ? request.aspectRatio : '16:9',
        resolution,
        durationSeconds: String(durationSec),
        // i2v restricts personGeneration; t2v allows the default.
        ...(request.firstFrame ? { personGeneration: 'allow_adult' } : {}),
      }
      if (request.seed !== undefined) parameters['seed'] = request.seed
      const res = await fetchFn(`${base}/v1beta/models/${model}:predictLongRunning`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ instances: [instance], parameters }),
      })
      const json = (await res.json()) as OperationSubmitResponse
      if (!res.ok || !json.name) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `veo submit ${res.status}: ${json.error?.message ?? res.statusText}`,
        )
      }
      return { kind: 'pending', providerTaskId: json.name }
    },

    async checkTask(providerTaskId): Promise<VideoGenResult> {
      const res = await fetchFn(`${base}/v1beta/${providerTaskId}`, { headers: headers() })
      const json = (await res.json()) as OperationPollResponse
      if (!res.ok) {
        throw new VideoGenError('PROVIDER_ERROR', `veo poll ${res.status}: ${json.error?.message ?? res.statusText}`)
      }
      if (json.error) {
        throw new VideoGenError('PROVIDER_ERROR', `veo operation failed: ${json.error.message ?? ''}`.trim())
      }
      if (!json.done) return { kind: 'pending', providerTaskId }
      const uri = json.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri
      if (!uri) throw new VideoGenError('PROVIDER_ERROR', 'veo operation done but returned no video uri')
      // Stored server-side ~2 days — download immediately with the API key.
      const r = await fetchFn(uri, { headers: { 'x-goog-api-key': config.apiKey } })
      if (!r.ok) throw new VideoGenError('PROVIDER_ERROR', `veo result download failed (${r.status})`)
      const mimeType = r.headers.get('content-type') ?? 'video/mp4'
      return { kind: 'completed', videos: [{ data: Buffer.from(await r.arrayBuffer()), mimeType }] }
    },
  }
}
