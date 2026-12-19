import { VideoGenError } from '../errors.js'
import { clampDuration, HAPPYWAN_RESOLUTIONS, mapResolution, nearestAspectRatio } from '../map.js'
import { HAPPYWAN_VIDEO_MODELS } from '../models.js'
import type {
  VideoGenCapabilities,
  VideoGenFrameRef,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResult,
} from '../types.js'

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'],
  durationRange: [2, 45],
  resolutions: ['480p', '720p', '1080p'],
  maxFrames: 2,
  frameInput: 'bytes',
  supports: {
    seed: false,
    negativePrompt: false,
    watermark: true,
    audio: true,
    cameraFixed: false,
    lastFrame: true,
    keyframes: true,
    videoEdit: true,
    videoExtend: true,
    mixedReferences: false,
  },
  execution: 'async',
  referenceVideoInput: 'url',
  referenceAudioInput: 'bytes',
  referenceAudioMaxBytes: 15 * 1024 * 1024,
  referenceAudioMimeTypes: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav'],
  referenceImageConstraint: {
    mimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/bmp',
      'image/webp',
      'image/heic',
      'image/heif',
      'image/tiff',
      'image/gif',
    ],
    maxBytes: 30 * 1024 * 1024,
    minWidth: 240,
    maxWidth: 8000,
    minHeight: 240,
    maxHeight: 8000,
    minAspectRatio: 0.125,
    maxAspectRatio: 8,
  },
  referenceVideoConstraint: {
    mimeTypes: ['video/mp4', 'video/quicktime'],
    maxBytes: 200 * 1024 * 1024,
    minDurationSec: 2,
    maxDurationSec: 45,
    maxTotalDurationSec: 45,
    minWidth: 240,
    maxWidth: 4096,
    minHeight: 240,
    maxHeight: 4096,
    minAspectRatio: 0.125,
    maxAspectRatio: 8,
    minFrameRate: 24,
    maxFrameRate: 60,
  },
  referenceAudioConstraint: {
    mimeTypes: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav'],
    maxBytes: 15 * 1024 * 1024,
    minDurationSec: 2,
    maxDurationSec: 45,
    maxTotalDurationSec: 45,
  },
  maxKeyframes: 2,
  maxReferenceImages: 50,
  maxReferenceVideos: 10,
  maxReferenceAudios: 10,
  maxTotalImages: 50,
  maxTotalReferences: 70,
}

const PRIME_MODEL = 'happywan-prime'

export type HappyWanProviderConfig = {
  apiKey: string
  baseUrl: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

type SubmitResponse = {
  output?: { task_id?: string; task_status?: string; code?: string; message?: string }
  code?: string
  message?: string
}

type TaskResponse = {
  output?: {
    task_id?: string
    task_status?: string
    video_url?: string
    code?: string
    message?: string
  }
  usage?: { output_video_duration?: number }
  code?: string
  message?: string
}

const ASPECT_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] as const

function capabilitiesFor(model: string = HAPPYWAN_VIDEO_MODELS[0].id): VideoGenCapabilities {
  return model === PRIME_MODEL
    ? { ...CAPABILITIES, resolutions: ['480p', '720p', '1080p', '4k'] }
    : CAPABILITIES
}

/**
 * HappyWan via Alibaba Cloud Model Studio (百炼) async video synthesis.
 *
 * Requires the workspace-scoped base URL
 * `https://{WorkspaceId}.{region}.maas.aliyuncs.com`.
 *
 * Lifecycle: POST /api/v1/services/aigc/video-generation/video-synthesis →
 * output.task_id, then poll GET /api/v1/tasks/{task_id} until task_status =
 * SUCCEEDED (result at output.video_url, valid for 24 hours — downloaded
 * immediately) or FAILED / CANCELED / UNKNOWN.
 */
export function createHappyWanProvider(config: HappyWanProviderConfig): VideoGenProvider {
  const base = config.baseUrl.replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? HAPPYWAN_VIDEO_MODELS[0].id

  const submitHeaders = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
    'x-dashscope-async': 'enable',
  })

  const pollHeaders = () => ({
    authorization: `Bearer ${config.apiKey}`,
  })

  function referenceImageInputs(request: VideoGenRequest): { url?: string; frame?: VideoGenFrameRef }[] {
    const urls = request.referenceImageUrls ?? []
    const frames = request.referenceImages ?? []
    const count = Math.max(urls.length, frames.length)
    return Array.from({ length: count }, (_, index) => ({
      ...(urls[index] ? { url: urls[index] } : {}),
      ...(frames[index] ? { frame: frames[index] } : {}),
    }))
  }

  function imageValue(input: { url?: string; frame?: VideoGenFrameRef }): string {
    if (input.url) return input.url
    if (input.frame) {
      return `data:${input.frame.mimeType};base64,${input.frame.data.toString('base64')}`
    }
    throw new VideoGenError('PROVIDER_ERROR', 'happywan image input requires bytes or a reachable URL')
  }

  function audioValue(audio: { url?: string; mimeType?: string; data?: Buffer }): string {
    if (audio.url) return audio.url
    if (audio.mimeType && audio.data) {
      return `data:${audio.mimeType};base64,${audio.data.toString('base64')}`
    }
    throw new VideoGenError('PROVIDER_ERROR', 'happywan audio input requires bytes or a reachable URL')
  }

  function buildPrompt(request: VideoGenRequest): string {
    if (request.compiled) return request.compiled.prompt
    let prompt = request.prompt
    const legend: string[] = []
    referenceImageInputs(request).forEach((_, index) => {
      legend.push(`图${index + 1}=${request.referenceImageLabels?.[index] ?? `参考图 ${index + 1}`}`)
    })
    ;(request.referenceVideos ?? []).forEach((video, index) => {
      legend.push(`视频${index + 1}=${video.label ?? `参考视频 ${index + 1}`}`)
    })
    ;(request.referenceAudios ?? []).forEach((audio, index) => {
      legend.push(`音频${index + 1}=${audio.label ?? `参考音频 ${index + 1}`}`)
    })
    if (legend.length > 0) prompt += `\n\n参考素材：${legend.join('；')}。`
    return prompt
  }

  function buildMedia(request: VideoGenRequest): Record<string, string>[] {
    const media: Record<string, string>[] = []
    const keyframes = request.keyframes ?? []
    const first = request.firstFrame
      ? imageValue({ frame: request.firstFrame })
      : request.frameUrls?.first ?? (keyframes[0] ? imageValue({ frame: keyframes[0] }) : undefined)
    const last = request.lastFrame
      ? imageValue({ frame: request.lastFrame })
      : request.frameUrls?.last ??
        (keyframes.length > 1 ? imageValue({ frame: keyframes[keyframes.length - 1]! }) : undefined)
    if (first) media.push({ type: 'first_frame', url: first })
    if (last) media.push({ type: 'last_frame', url: last })
    referenceImageInputs(request).forEach((input) => {
      media.push({ type: 'reference_image', url: imageValue(input) })
    })
    ;(request.referenceVideos ?? []).forEach((video) => {
      if (!video.url) {
        throw new VideoGenError('PROVIDER_ERROR', 'happywan reference video requires a reachable URL')
      }
      media.push({ type: 'reference_video', url: video.url })
    })
    ;(request.referenceAudios ?? []).forEach((audio) => {
      media.push({ type: 'reference_audio', url: audioValue(audio) })
    })
    return media
  }

  return {
    id: 'happywan',
    defaultModel,
    models: HAPPYWAN_VIDEO_MODELS,
    capabilities: capabilitiesFor(defaultModel),
    capabilitiesFor,

    async generate(request): Promise<VideoGenResult> {
      const model = request.model ?? defaultModel
      const caps = capabilitiesFor(model)
      const operation = request.videoOperation ?? 'generate'
      const media = buildMedia(request)
      const hasFrames = Boolean(request.firstFrame || request.lastFrame || request.frameUrls?.first || request.frameUrls?.last)
      const referenceTypes = media
        .map((item) => item['type'])
        .filter((type): type is string => type !== 'first_frame' && type !== 'last_frame')
      const hasReferences = referenceTypes.length > 0
      if (hasFrames && hasReferences) {
        throw new VideoGenError('PROVIDER_ERROR', 'happywan does not allow first/last frames together with reference materials')
      }
      if ((operation === 'edit' || operation === 'extend') && !referenceTypes.includes('reference_video')) {
        throw new VideoGenError('PROVIDER_ERROR', `happywan ${operation} requires a reference video`)
      }
      if (operation === 'extend' && referenceTypes.some((type) => type !== 'reference_video')) {
        throw new VideoGenError('PROVIDER_ERROR', 'happywan extend accepts only a reference video')
      }
      const prompt = buildPrompt(request).trim()
      if (!prompt && media.length === 0) {
        throw new VideoGenError('INVALID_REQUEST', 'happywan requires a prompt or media input')
      }

      const referenceTaskType =
        operation === 'edit'
          ? 'edit'
          : operation === 'extend'
            ? 'extend'
            : hasReferences
              ? 'reference'
              : 'auto'
      const ratio =
        operation !== 'generate' || hasFrames
          ? 'adaptive'
          : request.aspectRatio === 'adaptive'
            ? 'adaptive'
            : nearestAspectRatio(request.aspectRatio, [...ASPECT_RATIOS])
      const duration =
        operation === 'edit'
          ? -1
          : clampDuration(request.durationSec, caps.durationRange)
      const body = {
        model,
        input: {
          ...(prompt ? { prompt } : {}),
          ...(media.length > 0 ? { media } : {}),
        },
        parameters: {
          reference_task_type: referenceTaskType,
          resolution: mapResolution(request.resolution, HAPPYWAN_RESOLUTIONS),
          ratio,
          duration,
          audio: request.options.audio ?? true,
          watermark: request.options.watermark ?? false,
        },
      }
      const res = await fetchFn(`${base}/api/v1/services/aigc/video-generation/video-synthesis`, {
        method: 'POST',
        headers: submitHeaders(),
        body: JSON.stringify(body),
      })
      const json = (await res.json().catch(() => ({}))) as SubmitResponse
      const taskId = json.output?.task_id
      if (!res.ok || !taskId) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `happywan submit ${res.status}: ${json.code ?? json.output?.code ?? ''} ${json.message ?? json.output?.message ?? res.statusText}`.trim(),
        )
      }
      return { kind: 'pending', providerTaskId: taskId }
    },

    async checkTask(providerTaskId): Promise<VideoGenResult> {
      const res = await fetchFn(`${base}/api/v1/tasks/${encodeURIComponent(providerTaskId)}`, {
        headers: pollHeaders(),
      })
      const json = (await res.json().catch(() => ({}))) as TaskResponse
      if (!res.ok) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `happywan poll ${res.status}: ${json.code ?? json.output?.code ?? ''} ${json.message ?? json.output?.message ?? res.statusText}`.trim(),
        )
      }
      const output = json.output ?? {}
      const status = output.task_status
      if (status === 'SUCCEEDED') {
        const url = output.video_url
        if (!url) throw new VideoGenError('PROVIDER_ERROR', 'happywan task succeeded but returned no video_url')
        const response = await fetchFn(url)
        if (!response.ok) throw new VideoGenError('PROVIDER_ERROR', `happywan result download failed (${response.status})`)
        const mimeType = response.headers.get('content-type') ?? 'video/mp4'
        const seconds = json.usage?.output_video_duration
        const durationMs = typeof seconds === 'number' && seconds > 0 ? Math.round(seconds * 1000) : undefined
        return {
          kind: 'completed',
          videos: [{ data: Buffer.from(await response.arrayBuffer()), mimeType, ...(durationMs ? { durationMs } : {}) }],
        }
      }
      if (status === 'FAILED' || status === 'CANCELED' || status === 'CANCELLED' || status === 'UNKNOWN') {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `happywan task ${status}: ${output.code ?? ''} ${output.message ?? ''}`.trim(),
        )
      }
      return { kind: 'pending', providerTaskId }
    },
  }
}
