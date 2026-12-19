import { VideoGenError } from '../errors.js'
import {
  clampDuration,
  mapResolution,
  nearestAspectRatio,
  SEEDANCE_26_RESOLUTIONS,
  SEEDANCE_DRAFT_RESOLUTIONS,
  SEEDANCE_RESOLUTIONS,
} from '../map.js'
import { SEEDANCE_26_MODEL, SEEDANCE_BASE_MODEL, SEEDANCE_DRAFT_MODEL, SEEDANCE_VIDEO_MODELS } from '../models.js'
import { compileSeedancePrompt } from '../prompt/seedanceCompiler.js'
import type {
  VideoGenCapabilities,
  VideoGenFrameRef,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResult,
} from '../types.js'

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
  durationRange: [4, 30],
  resolutions: ['480p', '720p', '1080p', '4k'],
  maxFrames: 2,
  // Prefer public URLs; fall back to inline data URIs (Seedance format).
  frameInput: 'bytes',
  supports: {
    seed: true,
    negativePrompt: false,
    watermark: true,
    audio: true,
    cameraFixed: true,
    lastFrame: true,
    // first/last frames only (no middle keyframes); still counts as stitching.
    keyframes: true,
    videoEdit: true,
    videoExtend: true,
    // Seedance treats first/last frames and all-modal references as exclusive.
    mixedReferences: false,
  },
  execution: 'async',
  referenceAudioInput: 'bytes',
  referenceAudioMaxBytes: 15 * 1024 * 1024,
  referenceAudioMimeTypes: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav'],
  referenceImageConstraint: {
    mimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'image/bmp',
      'image/tiff',
      'image/gif',
      'image/heic',
      'image/heif',
    ],
    maxBytes: 30 * 1024 * 1024,
    minWidth: 300,
    maxWidth: 6000,
    minHeight: 300,
    maxHeight: 6000,
    minAspectRatio: 0.4,
    maxAspectRatio: 2.5,
  },
  referenceVideoConstraint: {
    mimeTypes: ['video/mp4', 'video/quicktime', 'video/x-m4v'],
    maxBytes: 200 * 1024 * 1024,
    minDurationSec: 2,
    maxDurationSec: 30,
    maxTotalDurationSec: 30,
    minWidth: 300,
    maxWidth: 6000,
    minHeight: 300,
    maxHeight: 6000,
    minAspectRatio: 0.4,
    maxAspectRatio: 2.5,
    minFrameRate: 24,
    maxFrameRate: 60,
    minPixels: 409_600,
    maxPixels: 8_295_044,
  },
  referenceAudioConstraint: {
    mimeTypes: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav'],
    maxBytes: 15 * 1024 * 1024,
    minDurationSec: 2,
    maxDurationSec: 30,
    maxTotalDurationSec: 30,
  },
  maxRequestBytes: 64 * 1024 * 1024,
  maxKeyframes: 2,
  maxReferenceImages: 30,
  maxReferenceVideos: 10,
  maxReferenceAudios: 10,
  maxTotalImages: 30,
  maxTotalReferences: 50,
}

export type SeedanceProviderConfig = {
  apiKey: string
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://ark.cn-beijing.volces.com'
const DEFAULT_MODEL = SEEDANCE_VIDEO_MODELS[0].id
const FLASH_MODEL = 'doubao-seedance-2-5-flash'

function isFlashModel(model: string | undefined): boolean {
  return (model ?? '').includes(FLASH_MODEL)
}

function isDraftModel(model: string | undefined): boolean {
  return model === SEEDANCE_DRAFT_MODEL
}

function isSeedance26(model: string | undefined): boolean {
  return model === SEEDANCE_26_MODEL
}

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
 * 字节 Seedance 2.5 / 2.6 via 火山方舟 (Ark content-generation tasks).
 *
 * Lifecycle: POST {base}/api/v3/contents/generations/tasks → `{ id }` (cgt-…),
 * then poll GET {base}/api/v3/contents/generations/tasks/{id} until
 * status = succeeded (result at content.video_url, time-limited — downloaded
 * immediately) or failed/cancelled.
 *
 * Task families (mutually exclusive per Ark docs):
 *   - text / first + last frame
 *   - all-modal reference (image / video / audio, up to 30 + 10 + 10)
 *   - edit (reference video, ratio=adaptive, duration=-1)
 *   - extend (reference video, ratio=adaptive)
 *
 * Images/audio travel as public URLs when configured, or as inline data URIs
 * (`data:<mime>;base64,...`) otherwise. Reference videos still need URLs.
 */
export function createSeedanceVideoProvider(config: SeedanceProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? DEFAULT_MODEL

  const headers = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
  })

  function keyframeInputs(request: VideoGenRequest): { url?: string; frame?: VideoGenFrameRef }[] {
    const urls = [...(request.keyframeUrls ?? [])].filter((url) => url !== '')
    if (urls.length === 0) {
      const fallback = request.frameUrls ?? {}
      if (fallback.first) urls.push(fallback.first)
      if (fallback.last) urls.push(fallback.last)
    }
    const frames = request.keyframes ?? []
    const fallbackFrames =
      frames.length > 0 ? frames : [request.firstFrame, request.lastFrame].filter((f): f is VideoGenFrameRef => Boolean(f))
    const count = Math.max(urls.length, fallbackFrames.length)
    return Array.from({ length: count }, (_, index) => ({
      ...(urls[index] ? { url: urls[index] } : {}),
      ...(fallbackFrames[index] ? { frame: fallbackFrames[index] } : {}),
    }))
  }

  function referenceImageInputs(request: VideoGenRequest): { url?: string; frame?: VideoGenFrameRef }[] {
    const urls = request.referenceImageUrls ?? []
    const frames = request.referenceImages ?? []
    const count = Math.max(urls.length, frames.length)
    return Array.from({ length: count }, (_, index) => ({
      ...(urls[index] ? { url: urls[index] } : {}),
      ...(frames[index] ? { frame: frames[index] } : {}),
    }))
  }

  /** Seedance accepts a URL or a `data:<mime>;base64,<...>` URI. */
  function imageValue(input: { url?: string; frame?: VideoGenFrameRef }): string {
    if (input.url) return input.url
    if (input.frame) {
      return `data:${input.frame.mimeType};base64,${input.frame.data.toString('base64')}`
    }
    throw new VideoGenError('PROVIDER_ERROR', 'seedance image input requires bytes or a reachable URL')
  }

  function audioValue(audio: { url?: string; mimeType?: string; data?: Buffer }): string {
    if (audio.url) return audio.url
    if (audio.mimeType && audio.data) {
      return `data:${audio.mimeType};base64,${audio.data.toString('base64')}`
    }
    throw new VideoGenError('PROVIDER_ERROR', 'seedance audio input requires bytes or a reachable URL')
  }

  function buildPrompt(request: VideoGenRequest): string {
    if (request.compiled) return request.compiled.prompt
    let prompt = request.prompt
    const legend: string[] = []
    referenceImageInputs(request).forEach((_, index) => {
      legend.push(`@图片${index + 1}=${request.referenceImageLabels?.[index] ?? `参考图 ${index + 1}`}`)
    })
    ;(request.referenceVideos ?? []).forEach((video, index) => {
      legend.push(`@视频${index + 1}=${video.label ?? `参考视频 ${index + 1}`}`)
    })
    ;(request.referenceAudios ?? []).forEach((audio, index) => {
      legend.push(`@音频${index + 1}=${audio.label ?? `参考音频 ${index + 1}`}`)
    })
    if (legend.length > 0) prompt += `\n\n参考素材：${legend.join('；')}。`
    const negative = request.options.negativePrompt?.trim()
    if (negative) prompt += `\n\nAvoid: ${negative}`
    return prompt
  }

  function compilePrompt(request: VideoGenRequest) {
    return compileSeedancePrompt({
      prompt: request.prompt,
      imageLabels: referenceImageInputs(request).map(
        (_, index) => request.referenceImageLabels?.[index] ?? `参考图 ${index + 1}`,
      ),
      imageUsages: request.referenceImageUsages,
      videoLabels: (request.referenceVideos ?? []).map(
        (video, index) => video.label ?? (video.role === 'edit' ? '待编辑视频' : `参考视频 ${index + 1}`),
      ),
      videoRoles: (request.referenceVideos ?? []).map((video) => video.role),
      audioLabels: (request.referenceAudios ?? []).map(
        (audio, index) => audio.label ?? `参考音频 ${index + 1}`,
      ),
      ...(request.options.negativePrompt ? { negativePrompt: request.options.negativePrompt } : {}),
    })
  }

  function buildContent(
    request: VideoGenRequest,
    keyframes: { url?: string; frame?: VideoGenFrameRef }[],
  ): Record<string, unknown>[] {
    const refImages = referenceImageInputs(request)
    const hasReferences =
      refImages.length > 0 ||
      (request.referenceVideos?.length ?? 0) > 0 ||
      (request.referenceAudios?.length ?? 0) > 0

    if (hasReferences && keyframes.length > 0) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        'seedance does not allow first/last frames together with all-modal references',
      )
    }

    const content: Record<string, unknown>[] = [{ type: 'text', text: buildPrompt(request) }]
    if (hasReferences) {
      refImages.forEach((input) => {
        content.push({ type: 'image_url', image_url: { url: imageValue(input) }, role: 'reference_image' })
      })
      ;(request.referenceVideos ?? []).forEach((video) => {
        if (!video.url) {
          throw new VideoGenError('PROVIDER_ERROR', 'seedance reference video requires a reachable URL')
        }
        content.push({ type: 'video_url', video_url: { url: video.url }, role: 'reference_video' })
      })
      ;(request.referenceAudios ?? []).forEach((audio) => {
        content.push({ type: 'audio_url', audio_url: { url: audioValue(audio) }, role: 'reference_audio' })
      })
      return content
    }

    if (keyframes.length > 2) {
      throw new VideoGenError('PROVIDER_ERROR', 'seedance accepts at most two keyframes (first/last)')
    }
    if (keyframes[0]) {
      content.push({ type: 'image_url', image_url: { url: imageValue(keyframes[0]) }, role: 'first_frame' })
    }
    if (keyframes[1]) {
      content.push({ type: 'image_url', image_url: { url: imageValue(keyframes[1]) }, role: 'last_frame' })
    }
    return content
  }

  return {
    id: 'seedance',
    defaultModel,
    capabilities: CAPABILITIES,
    capabilitiesFor: (model) => {
      if (isDraftModel(model)) {
        return {
          ...CAPABILITIES,
          resolutions: ['480p'],
        }
      }
      if (isSeedance26(model)) {
        return {
          ...CAPABILITIES,
          resolutions: ['720p', '1080p', '4k'],
        }
      }
      if (!isFlashModel(model)) return CAPABILITIES
      return {
        ...CAPABILITIES,
        resolutions: ['480p', '720p'],
        maxReferenceImages: 10,
        maxReferenceVideos: 5,
        maxReferenceAudios: 5,
        maxTotalImages: 10,
        maxTotalReferences: 20,
      }
    },
    compilePrompt,

    async generate(request): Promise<VideoGenResult> {
      if (!request.compiled) {
        const compiled = compilePrompt(request)
        request = { ...request, compiled, prompt: compiled.prompt }
      }
      const keyframes = keyframeInputs(request)
      const hasReferences =
        (request.referenceImageUrls?.length ?? 0) > 0 ||
        (request.referenceImages?.length ?? 0) > 0 ||
        (request.referenceVideos?.length ?? 0) > 0 ||
        (request.referenceAudios?.length ?? 0) > 0
      const operation = request.videoOperation ?? 'generate'
      if ((operation === 'edit' || operation === 'extend') && (request.referenceVideos?.length ?? 0) === 0) {
        throw new VideoGenError('PROVIDER_ERROR', `seedance ${operation} requires a reference video`)
      }

      const content = buildContent(request, keyframes)
      const hasFrames = keyframes.length > 0
      const selectedModel = request.model ?? defaultModel
      const draft = isDraftModel(selectedModel)
      // Ark requires adaptive ratio for edit/extend and first/last-frame tasks.
      const ratio =
        operation !== 'generate' || hasFrames
          ? 'adaptive'
          : request.aspectRatio === 'adaptive'
            ? 'adaptive'
            : nearestAspectRatio(request.aspectRatio, CAPABILITIES.aspectRatios)

      const body: Record<string, unknown> = {
        model: draft ? SEEDANCE_BASE_MODEL : selectedModel,
        content,
        ratio,
        duration: operation === 'edit' ? -1 : clampDuration(request.durationSec, CAPABILITIES.durationRange),
        resolution: mapResolution(
          request.resolution,
          draft
            ? SEEDANCE_DRAFT_RESOLUTIONS
            : isSeedance26(selectedModel)
              ? SEEDANCE_26_RESOLUTIONS
              : SEEDANCE_RESOLUTIONS,
        ),
        // 同步音频不额外计费(官方与网关口径一致),默认开启;显式 options.audio=false 关闭。
        generate_audio: request.options.audio ?? true,
        watermark: request.options.watermark ?? false,
        camera_fixed: request.options.cameraFixed ?? false,
      }
      if (draft) body['draft'] = true
      if (request.seed !== undefined) body['seed'] = request.seed
      if (operation === 'edit' || operation === 'extend') {
        body['omni_reference_task_type'] = operation
        body['output_format'] = 'mov'
      } else if (hasReferences) {
        body['omni_reference_task_type'] = 'reference'
      }

      const payload = JSON.stringify(body)
      const maxRequestBytes = CAPABILITIES.maxRequestBytes ?? 64 * 1024 * 1024
      if (Buffer.byteLength(payload) > maxRequestBytes) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `seedance request body exceeds ${Math.floor(maxRequestBytes / 1024 / 1024)} MB; use public URLs or shorter reference audio`,
        )
      }
      const res = await fetchFn(`${base}/api/v3/contents/generations/tasks`, {
        method: 'POST',
        headers: headers(),
        body: payload,
      })
      const json = (await res.json().catch(() => ({}))) as TaskCreateResponse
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
      const json = (await res.json().catch(() => ({}))) as TaskGetResponse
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
