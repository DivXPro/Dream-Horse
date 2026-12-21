import { VideoGenError } from '../errors.js'
import { GOOGLE_VIDEO_MODEL_ALIASES, GOOGLE_VIDEO_MODELS } from '../models.js'
import type {
  VideoGenCapabilities,
  VideoGenFrameRef,
  VideoGenProvider,
  VideoGenResult,
} from '../types.js'

const MAX_REQUEST_BYTES = 20_000_000
const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '9:16'],
  durationRange: [3, 15],
  resolutions: ['720p', '1080p', '4k'],
  maxFrames: 2,
  frameInput: 'bytes',
  maxReferenceImages: 6,
  maxRequestBytes: MAX_REQUEST_BYTES,
  supports: { seed: false, negativePrompt: false, watermark: false, audio: false, cameraFixed: false, lastFrame: true, keyframes: false },
  execution: 'async',
}

export type VeoProviderConfig = {
  apiKey: string
  baseUrl?: string
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://generativelanguage.googleapis.com'

type VideoContent = {
  type?: string
  data?: string
  uri?: string
  mime_type?: string
}

type InteractionResponse = {
  id?: string
  status?: string
  error?: { message?: string }
  errors?: { message?: string; code?: string }[]
  steps?: { type?: string; content?: VideoContent[] }[]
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

export function createVeoProvider(config: VeoProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = GOOGLE_VIDEO_MODELS[0].id
  const interactions = `${base}/v1beta/interactions`
  const auth = { 'x-goog-api-key': config.apiKey }
  const interactionHeaders = { ...auth, 'api-revision': '2026-05-20' }

  function inlineFrame(frame: VideoGenFrameRef) {
    return { type: 'image', mime_type: frame.mimeType, data: frame.data.toString('base64') }
  }

  function fileUrl(uri: string) {
    const url = new URL(uri, `${base}/v1beta/`)
    if ((url.origin !== new URL(base).origin && url.origin !== DEFAULT_BASE) || url.username || url.password) {
      throw new VideoGenError('PROVIDER_ERROR', 'Google video returned an unexpected download origin')
    }
    return url
  }

  async function downloadVideo(url: URL, mimeType?: string): Promise<VideoGenResult> {
    let response = await fetchFn(url.href, { headers: auth, redirect: 'manual' })
    const location = response.headers.get('location')
    if (response.status >= 300 && response.status < 400 && location) {
      const destination = new URL(location, url)
      const sameOrigin = destination.origin === url.origin
      if ((!sameOrigin && destination.origin !== 'https://storage.googleapis.com') || destination.username || destination.password) {
        throw new VideoGenError('PROVIDER_ERROR', 'Google video returned an unexpected download redirect')
      }
      response = await fetchFn(destination.href, { ...(sameOrigin ? { headers: auth } : {}), redirect: 'error' })
    }
    if (!response.ok) throw new VideoGenError('PROVIDER_ERROR', `Google video download failed (${response.status})`)
    return {
      kind: 'completed',
      videos: [{ data: Buffer.from(await response.arrayBuffer()), mimeType: mimeType ?? response.headers.get('content-type') ?? 'video/mp4' }],
    }
  }

  async function interactionResult(json: InteractionResponse, providerTaskId: string): Promise<VideoGenResult> {
    const error = json.error?.message ?? json.errors?.[0]?.message ?? json.errors?.[0]?.code
    if (json.status === 'in_progress' || json.status === 'queued') return { kind: 'pending', providerTaskId }
    if (json.status !== 'completed') {
      throw new VideoGenError('PROVIDER_ERROR', `Gemini Omni interaction ${json.status ?? 'returned no status'}${error ? `: ${error}` : ''}`)
    }
    const video = json.steps?.filter(({ type }) => type === 'model_output')
      .flatMap(({ content }) => content ?? []).find(({ type }) => type === 'video')
    if (video?.data) {
      return { kind: 'completed', videos: [{ data: Buffer.from(video.data, 'base64'), mimeType: video.mime_type ?? 'video/mp4' }] }
    }
    if (!video?.uri) throw new VideoGenError('PROVIDER_ERROR', 'Gemini Omni completed without a video')
    const url = fileUrl(video.uri)
    const name = url.pathname.match(/\/v1beta\/files\/([\w-]+)(?::download)?$/)?.[1]
    if (!name) throw new VideoGenError('PROVIDER_ERROR', 'Gemini Omni returned an invalid file URI')
    const file = new URL(`/v1beta/files/${name}`, url)
    const statusResponse = await fetchFn(file.href, { headers: auth, redirect: 'error' })
    const status = (await statusResponse.json()) as { state?: string; error?: { message?: string } }
    if (!statusResponse.ok) {
      throw new VideoGenError('PROVIDER_ERROR', `Gemini Omni file status ${statusResponse.status}: ${status.error?.message ?? statusResponse.statusText}`)
    }
    if (status.state === 'PROCESSING') return { kind: 'pending', providerTaskId }
    if (status.state !== 'ACTIVE') throw new VideoGenError('PROVIDER_ERROR', `Gemini Omni file state: ${status.state ?? 'unknown'}`)
    file.pathname += ':download'
    file.searchParams.set('alt', 'media')
    return downloadVideo(file, video.mime_type)
  }

  function interactionError(response: Response, json: InteractionResponse, action: string) {
    return new VideoGenError('PROVIDER_ERROR', `Gemini Omni ${action} ${response.status}: ${json.error?.message ?? response.statusText}`)
  }

  return {
    id: 'veo',
    defaultModel,
    models: GOOGLE_VIDEO_MODELS,
    modelAliases: GOOGLE_VIDEO_MODEL_ALIASES,
    capabilities: CAPABILITIES,

    async generate(request): Promise<VideoGenResult> {
      const { firstFrame, lastFrame, referenceImages = [] } = request
      const frames = [firstFrame, lastFrame].filter((frame): frame is VideoGenFrameRef => Boolean(frame))
      const frameInstruction = firstFrame && lastFrame
        ? 'Use the first two input images as the first and last frames, respectively.'
        : firstFrame ? 'Use the first input image as the opening frame.' : ''
      const duration = Math.max(3, Math.min(firstFrame && lastFrame ? 10 : 15, Math.round(request.durationSec)))
      const images = [...frames, ...referenceImages].map(inlineFrame)
      const prompt = [frameInstruction, request.prompt].filter(Boolean).join('\n\n')
      const body = JSON.stringify({
        model: defaultModel,
        background: true,
        store: true,
        input: images.length ? [...images, { type: 'text', text: prompt }] : prompt,
        response_format: {
          type: 'video',
          aspect_ratio: CAPABILITIES.aspectRatios.includes(request.aspectRatio) ? request.aspectRatio : '16:9',
          resolution: CAPABILITIES.resolutions.includes(request.resolution) ? request.resolution : '720p',
          duration: `${duration}s`,
          delivery: 'uri',
        },
      })
      if (Buffer.byteLength(body) > MAX_REQUEST_BYTES) {
        throw new VideoGenError('INVALID_REQUEST', 'Gemini Omni inline video request exceeds 20 MB')
      }
      const res = await fetchFn(interactions, {
        method: 'POST',
        headers: { ...interactionHeaders, 'content-type': 'application/json' },
        body,
        redirect: 'error',
      })
      const json = (await res.json()) as InteractionResponse
      if (!res.ok || !json.id) throw interactionError(res, json, 'submit')
      return interactionResult(json, json.id)
    },

    async checkTask(providerTaskId): Promise<VideoGenResult> {
      if (!/^models\/[\w.-]+\/operations\/[\w.-]+$/.test(providerTaskId)) {
        const res = await fetchFn(`${interactions}/${encodeURIComponent(providerTaskId)}`, { headers: interactionHeaders, redirect: 'error' })
        const json = (await res.json()) as InteractionResponse
        if (!res.ok) throw interactionError(res, json, 'poll')
        return interactionResult(json, providerTaskId)
      }
      const res = await fetchFn(`${base}/v1beta/${providerTaskId}`, { headers: auth, redirect: 'error' })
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
      return downloadVideo(fileUrl(uri))
    },
  }
}
