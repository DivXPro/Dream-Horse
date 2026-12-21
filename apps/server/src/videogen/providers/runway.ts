import { VideoGenError } from '../errors.js'
import { clampDuration, nearestAspectRatio } from '../map.js'
import { RUNWAY_VIDEO_MODELS } from '../models.js'
import type {
  GeneratedVideo,
  VideoGenCapabilities,
  VideoGenFrameRef,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResolution,
  VideoGenResult,
  VideoGenVideoRef,
} from '../types.js'

const BASE_ASPECT_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] as const
const MAX_INLINE_BYTES = 5 * 1024 * 1024

const RATIOS_480: Record<string, string> = {
  '21:9': '992:432',
  '16:9': '854:480',
  '4:3': '752:560',
  '1:1': '640:640',
  '3:4': '560:752',
  '9:16': '480:854',
}

const RATIOS_480_SEEDANCE2: Record<string, string> = {
  '21:9': '992:432',
  '16:9': '864:496',
  '4:3': '752:560',
  '1:1': '640:640',
  '3:4': '560:752',
  '9:16': '496:864',
}

const RATIOS_720: Record<string, string> = {
  '21:9': '1470:630',
  '16:9': '1280:720',
  '4:3': '1112:834',
  '1:1': '960:960',
  '3:4': '834:1112',
  '9:16': '720:1280',
}

const RATIOS_1080: Record<string, string> = {
  '21:9': '2206:946',
  '16:9': '1920:1080',
  '4:3': '1664:1248',
  '1:1': '1440:1440',
  '3:4': '1248:1664',
  '9:16': '1080:1920',
}

const RATIOS_4K: Record<string, string> = {
  '21:9': '3840:1646',
  '16:9': '3840:2160',
  '4:3': '3840:2880',
  '1:1': '3840:3840',
  '3:4': '2880:3840',
  '9:16': '2160:3840',
}

const RATIOS_4K_HAPPYWAN: Record<string, string> = {
  '21:9': '4410:1890',
  '16:9': '3840:2160',
  '4:3': '3336:2502',
  '1:1': '2880:2880',
  '3:4': '2502:3336',
  '9:16': '2160:3840',
}

const GEN45_T2V_RATIOS: Record<string, string> = {
  '16:9': '1280:720',
  '9:16': '720:1280',
}

const GEN45_I2V_RATIOS: Record<string, string> = {
  '21:9': '1584:672',
  '16:9': '1280:720',
  '4:3': '1104:832',
  '1:1': '960:960',
  '3:4': '832:1104',
  '9:16': '720:1280',
}

const SEEDANCE_RATIOS = {
  '480p': RATIOS_480,
  '720p': RATIOS_720,
  '1080p': RATIOS_1080,
  '4k': RATIOS_4K,
} as const

const SEEDANCE2_RATIOS = {
  '480p': RATIOS_480_SEEDANCE2,
  '720p': RATIOS_720,
  '1080p': RATIOS_1080,
  '4k': RATIOS_4K,
} as const

const HAPPYWAN_RATIOS = {
  '480p': RATIOS_480,
  '720p': RATIOS_720,
  '1080p': RATIOS_1080,
  '4k': RATIOS_4K_HAPPYWAN,
} as const

const KLING_RATIOS = {
  '480p': RATIOS_480,
  '1080p': RATIOS_1080,
} as const

type RatioKind = 'seedance' | 'happywan' | 'kling' | 'pixverse' | 'gen45'

type RunwayModelSpec = {
  aspectRatios: readonly string[]
  resolutions: readonly VideoGenResolution[]
  durationRange: [number, number]
  maxFrames: 0 | 1 | 2
  lastFrame: boolean
  audio: boolean
  seed: boolean
  maxReferenceImages: number
  maxReferenceVideos: number
  maxReferenceAudios: number
  maxTotalImages?: number
  maxTotalReferences?: number
  ratioKind: RatioKind
  ratios: Partial<Record<VideoGenResolution, Record<string, string>>>
  autoRatios?: Partial<Record<VideoGenResolution, string>>
  i2vReferences: boolean
  i2vReferenceVideos: boolean
  i2vReferenceAudio: boolean
}

const NO_REFS = { maxReferenceImages: 0, maxReferenceVideos: 0, maxReferenceAudios: 0 } as const

const SEEDANCE_2_REFS = {
  maxReferenceImages: 9,
  maxReferenceVideos: 3,
  maxReferenceAudios: 3,
  maxTotalImages: 9,
  maxTotalReferences: 15,
} as const

const SEEDANCE_2_5_REFS = {
  maxReferenceImages: 30,
  maxReferenceVideos: 10,
  maxReferenceAudios: 10,
  maxTotalImages: 30,
  maxTotalReferences: 50,
} as const

const SEEDANCE_2_5_FLASH_REFS = {
  maxReferenceImages: 10,
  maxReferenceVideos: 5,
  maxReferenceAudios: 5,
  maxTotalImages: 10,
  maxTotalReferences: 20,
} as const

const HAPPYWAN_REFS = {
  maxReferenceImages: 50,
  maxReferenceVideos: 10,
  maxReferenceAudios: 10,
  maxTotalImages: 50,
  maxTotalReferences: 70,
} as const

const PIXVERSE_REFS = {
  maxReferenceImages: 30,
  maxReferenceVideos: 5,
  maxReferenceAudios: 5,
  maxTotalImages: 30,
  maxTotalReferences: 40,
} as const

const SPECS: Record<string, RunwayModelSpec> = {
  'gen4.5': {
    aspectRatios: [...BASE_ASPECT_RATIOS],
    resolutions: ['720p'],
    durationRange: [2, 10],
    maxFrames: 1,
    lastFrame: false,
    audio: false,
    seed: true,
    ...NO_REFS,
    ratioKind: 'gen45',
    ratios: {},
    i2vReferences: false,
    i2vReferenceVideos: false,
    i2vReferenceAudio: false,
  },
  seedance2_5: {
    aspectRatios: [...BASE_ASPECT_RATIOS, 'adaptive'],
    resolutions: ['480p', '720p', '1080p', '4k'],
    durationRange: [4, 30],
    maxFrames: 2,
    lastFrame: true,
    audio: true,
    seed: true,
    ...SEEDANCE_2_5_REFS,
    ratioKind: 'seedance',
    ratios: SEEDANCE_RATIOS,
    i2vReferences: true,
    i2vReferenceVideos: false,
    i2vReferenceAudio: true,
  },
  seedance2_5_flash: {
    aspectRatios: [...BASE_ASPECT_RATIOS, 'adaptive'],
    resolutions: ['480p', '720p'],
    durationRange: [4, 30],
    maxFrames: 2,
    lastFrame: true,
    audio: true,
    seed: true,
    ...SEEDANCE_2_5_FLASH_REFS,
    ratioKind: 'seedance',
    ratios: SEEDANCE_RATIOS,
    i2vReferences: true,
    i2vReferenceVideos: false,
    i2vReferenceAudio: true,
  },
  seedance2: {
    aspectRatios: [...BASE_ASPECT_RATIOS, 'adaptive'],
    resolutions: ['480p', '720p', '1080p', '4k'],
    durationRange: [4, 15],
    maxFrames: 2,
    lastFrame: true,
    audio: true,
    seed: true,
    ...SEEDANCE_2_REFS,
    ratioKind: 'seedance',
    ratios: SEEDANCE2_RATIOS,
    i2vReferences: true,
    i2vReferenceVideos: false,
    i2vReferenceAudio: true,
  },
  seedance2_fast: {
    aspectRatios: [...BASE_ASPECT_RATIOS, 'adaptive'],
    resolutions: ['480p', '720p'],
    durationRange: [4, 15],
    maxFrames: 2,
    lastFrame: true,
    audio: true,
    seed: true,
    ...SEEDANCE_2_REFS,
    ratioKind: 'seedance',
    ratios: SEEDANCE2_RATIOS,
    i2vReferences: true,
    i2vReferenceVideos: false,
    i2vReferenceAudio: true,
  },
  seedance2_mini: {
    aspectRatios: [...BASE_ASPECT_RATIOS, 'adaptive'],
    resolutions: ['480p', '720p'],
    durationRange: [4, 15],
    maxFrames: 2,
    lastFrame: true,
    audio: true,
    seed: true,
    ...SEEDANCE_2_REFS,
    ratioKind: 'seedance',
    ratios: SEEDANCE2_RATIOS,
    i2vReferences: true,
    i2vReferenceVideos: false,
    i2vReferenceAudio: true,
  },
  happywan: {
    aspectRatios: [...BASE_ASPECT_RATIOS, 'adaptive'],
    resolutions: ['480p', '720p', '1080p'],
    durationRange: [2, 45],
    maxFrames: 2,
    lastFrame: true,
    audio: true,
    seed: false,
    ...HAPPYWAN_REFS,
    ratioKind: 'happywan',
    ratios: HAPPYWAN_RATIOS,
    autoRatios: { '480p': 'auto_480p', '720p': 'auto_720p', '1080p': 'auto_1080p' },
    i2vReferences: true,
    i2vReferenceVideos: true,
    i2vReferenceAudio: true,
  },
  happywan_prime: {
    aspectRatios: [...BASE_ASPECT_RATIOS, 'adaptive'],
    resolutions: ['480p', '720p', '1080p', '4k'],
    durationRange: [2, 45],
    maxFrames: 2,
    lastFrame: true,
    audio: true,
    seed: false,
    ...HAPPYWAN_REFS,
    ratioKind: 'happywan',
    ratios: HAPPYWAN_RATIOS,
    autoRatios: { '480p': 'auto_480p', '720p': 'auto_720p', '1080p': 'auto_1080p', '4k': 'auto_4k' },
    i2vReferences: true,
    i2vReferenceVideos: true,
    i2vReferenceAudio: true,
  },
  kling_4_5: {
    aspectRatios: [...BASE_ASPECT_RATIOS, 'adaptive'],
    resolutions: ['480p', '1080p'],
    durationRange: [3, 45],
    maxFrames: 2,
    lastFrame: true,
    audio: false,
    seed: false,
    ...NO_REFS,
    ratioKind: 'kling',
    ratios: KLING_RATIOS,
    autoRatios: { '480p': 'auto_480p', '1080p': 'auto_1080p' },
    i2vReferences: false,
    i2vReferenceVideos: false,
    i2vReferenceAudio: false,
  },
  pixverse_v7: {
    aspectRatios: ['16:9', '9:16', '4:3', '3:4', '1:1', '2:3', '3:2', '21:9', 'adaptive'],
    resolutions: ['480p', '720p', '1080p', '2k'],
    durationRange: [3, 60],
    maxFrames: 1,
    lastFrame: false,
    audio: true,
    seed: true,
    ...PIXVERSE_REFS,
    ratioKind: 'pixverse',
    ratios: {},
    i2vReferences: false,
    i2vReferenceVideos: false,
    i2vReferenceAudio: false,
  },
}

const PIXVERSE_RESOLUTION_MAP: Record<VideoGenResolution, string> = {
  '480p': '480p',
  '720p': '720p',
  '768p': '720p',
  '1080p': '1080p',
  '2k': '2k',
  '4k': '2k',
}

const PIXVERSE_ASPECT_RATIOS = ['16:9', '9:16', '4:3', '3:4', '1:1', '2:3', '3:2', '21:9'] as const

const DEFAULT_MODEL = RUNWAY_VIDEO_MODELS[0].id
const DEFAULT_BASE = 'https://api.dev.runwayml.com'
const DEFAULT_VERSION = '2024-11-06'

function specFor(model: string | undefined): RunwayModelSpec {
  const spec = model ? SPECS[model] : undefined
  if (!spec) {
    throw new VideoGenError('INVALID_REQUEST', `Runway model "${model ?? ''}" is not supported`)
  }
  return spec
}

function capabilitiesFor(model: string = DEFAULT_MODEL): VideoGenCapabilities {
  const spec = specFor(model)
  const hasRefs = spec.maxReferenceImages > 0 || spec.maxReferenceVideos > 0 || spec.maxReferenceAudios > 0
  return {
    modes: ['text_to_video', 'image_to_video'],
    aspectRatios: [...spec.aspectRatios],
    durationRange: spec.durationRange,
    resolutions: [...spec.resolutions],
    maxFrames: spec.maxFrames,
    frameInput: 'bytes',
    supports: {
      seed: spec.seed,
      negativePrompt: false,
      watermark: false,
      audio: spec.audio,
      cameraFixed: false,
      lastFrame: spec.lastFrame,
      keyframes: spec.lastFrame,
      mixedReferences: false,
    },
    execution: 'async',
    referenceVideoInput: 'bytes',
    referenceAudioInput: 'bytes',
    maxKeyframes: spec.lastFrame ? 2 : 0,
    maxReferenceImages: spec.maxReferenceImages,
    maxReferenceVideos: spec.maxReferenceVideos,
    maxReferenceAudios: spec.maxReferenceAudios,
    ...(hasRefs && spec.maxTotalImages !== undefined ? { maxTotalImages: spec.maxTotalImages } : {}),
    ...(hasRefs && spec.maxTotalReferences !== undefined ? { maxTotalReferences: spec.maxTotalReferences } : {}),
  }
}

function isPublicUri(value: string): boolean {
  return value.startsWith('https://') || value.startsWith('runway://') || value.startsWith('data:')
}

function toDataUri(mimeType: string, data: Buffer): string {
  return `data:${mimeType};base64,${data.toString('base64')}`
}

function imageInput(input: { url?: string; frame?: VideoGenFrameRef }): string {
  if (input.url && isPublicUri(input.url)) return input.url
  if (input.frame) {
    if (input.frame.data.length > MAX_INLINE_BYTES) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        'runway inline image exceeds 5 MB; set VIDEO_GEN_PUBLIC_BASE_URL to a public HTTPS address',
      )
    }
    return toDataUri(input.frame.mimeType, input.frame.data)
  }
  if (input.url) return input.url
  throw new VideoGenError('PROVIDER_ERROR', 'runway image input requires bytes or a reachable URL')
}

function videoInput(video: VideoGenVideoRef): string {
  if (video.url && isPublicUri(video.url)) return video.url
  if (video.data) {
    if (video.data.length > MAX_INLINE_BYTES) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        'runway inline reference video exceeds 5 MB; set VIDEO_GEN_PUBLIC_BASE_URL to a public HTTPS address',
      )
    }
    return toDataUri(video.mimeType ?? 'video/mp4', video.data)
  }
  if (video.url) return video.url
  throw new VideoGenError('PROVIDER_ERROR', 'runway reference video requires bytes or a reachable URL')
}

function audioInput(audio: { url?: string; mimeType?: string; data?: Buffer }): string {
  if (audio.url && isPublicUri(audio.url)) return audio.url
  if (audio.data && audio.mimeType) {
    if (audio.data.length > MAX_INLINE_BYTES) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        'runway inline reference audio exceeds 5 MB; set VIDEO_GEN_PUBLIC_BASE_URL to a public HTTPS address',
      )
    }
    return toDataUri(audio.mimeType, audio.data)
  }
  if (audio.url) return audio.url
  throw new VideoGenError('PROVIDER_ERROR', 'runway reference audio requires bytes or a reachable URL')
}

function mergeImageInputs(
  urls: string[] | undefined,
  frames: VideoGenFrameRef[] | undefined,
): { url?: string; frame?: VideoGenFrameRef }[] {
  const list = urls ?? []
  const bytes = frames ?? []
  const count = Math.max(list.length, bytes.length)
  return Array.from({ length: count }, (_, index) => ({
    ...(list[index] ? { url: list[index] } : {}),
    ...(bytes[index] ? { frame: bytes[index] } : {}),
  }))
}

function referenceTag(ratioKind: RatioKind, kind: 'image' | 'video' | 'audio', index: number): string {
  const label = kind === 'image' ? 'Image' : kind === 'video' ? 'Video' : 'Audio'
  if (ratioKind === 'pixverse') return `@${label}${index + 1}`
  if (ratioKind === 'seedance') return `@${label} ${index + 1}`
  return `${label} ${index + 1}`
}

function buildPrompt(request: VideoGenRequest, spec: RunwayModelSpec): string {
  if (request.compiled) return request.compiled.prompt
  let prompt = request.prompt
  const legend: string[] = []
  mergeImageInputs(request.referenceImageUrls, request.referenceImages).forEach((_, index) => {
    legend.push(
      `${referenceTag(spec.ratioKind, 'image', index)}=${request.referenceImageLabels?.[index] ?? `参考图 ${index + 1}`}`,
    )
  })
  ;(request.referenceVideos ?? []).forEach((video, index) => {
    legend.push(`${referenceTag(spec.ratioKind, 'video', index)}=${video.label ?? `参考视频 ${index + 1}`}`)
  })
  ;(request.referenceAudios ?? []).forEach((audio, index) => {
    legend.push(`${referenceTag(spec.ratioKind, 'audio', index)}=${audio.label ?? `参考音频 ${index + 1}`}`)
  })
  if (legend.length > 0) prompt += `\n\n参考素材：${legend.join('；')}。`
  return prompt
}

function ratioFor(spec: RunwayModelSpec, aspectRatio: string, resolution: VideoGenResolution): string | undefined {
  if (aspectRatio === 'adaptive') {
    if (spec.autoRatios) return spec.autoRatios[resolution]
    const table = spec.ratios[resolution]
    return table?.['16:9'] ?? table?.['9:16']
  }
  const table = spec.ratios[resolution]
  if (!table) return undefined
  if (table[aspectRatio]) return table[aspectRatio]
  return table[nearestAspectRatio(aspectRatio, Object.keys(table))]
}

export type RunwayProviderConfig = {
  apiKey: string
  baseUrl?: string
  version?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

type SubmitResponse = {
  id?: string
  error?: string
  message?: string
}

type TaskResponse = {
  id?: string
  status?: string
  output?: string[]
  failure?: string
  failureCode?: string
  error?: string
  message?: string
}

/**
 * Runway Dev API channel (text-to-video / image-to-video).
 *
 * Lifecycle: POST /v1/{text_to_video|image_to_video} → { id },
 * then poll GET /v1/tasks/{id} until status = SUCCEEDED (output is an array of
 * time-limited URLs, downloaded immediately) or FAILED / CANCELLED.
 *
 * Media inputs accept public HTTPS URLs, Runway upload URIs, or inline data
 * URIs up to 5 MB.
 */
export function createRunwayProvider(config: RunwayProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? DEFAULT_MODEL
  const version = config.version ?? DEFAULT_VERSION

  const headers = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
    'x-runway-version': version,
  })

  function frameEntries(request: VideoGenRequest): { first?: { url?: string; frame?: VideoGenFrameRef }; last?: { url?: string; frame?: VideoGenFrameRef } } {
    const keyframes = request.keyframes ?? []
    const first =
      request.firstFrame || request.frameUrls?.first
        ? {
            ...(request.frameUrls?.first ? { url: request.frameUrls.first } : {}),
            ...(request.firstFrame ? { frame: request.firstFrame } : {}),
          }
        : keyframes[0]
          ? { frame: keyframes[0] }
          : undefined
    const last =
      request.lastFrame || request.frameUrls?.last
        ? {
            ...(request.frameUrls?.last ? { url: request.frameUrls.last } : {}),
            ...(request.lastFrame ? { frame: request.lastFrame } : {}),
          }
        : keyframes.length > 1
          ? { frame: keyframes[keyframes.length - 1]! }
          : undefined
    return { ...(first ? { first } : {}), ...(last ? { last } : {}) }
  }

  function pushReferences(body: Record<string, unknown>, request: VideoGenRequest, spec: RunwayModelSpec): boolean {
    const model = request.model ?? defaultModel
    const images = mergeImageInputs(request.referenceImageUrls, request.referenceImages)
    const videos = request.referenceVideos ?? []
    const audios = request.referenceAudios ?? []
    if (images.length > 0) {
      if (spec.maxReferenceImages === 0) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} does not accept reference images`)
      }
      if (images.length > spec.maxReferenceImages) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} accepts at most ${spec.maxReferenceImages} reference images`)
      }
      body['references'] = images.map((input) => ({ uri: imageInput(input) }))
    }
    if (videos.length > 0) {
      if (spec.maxReferenceVideos === 0) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} does not accept reference videos`)
      }
      if (videos.length > spec.maxReferenceVideos) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} accepts at most ${spec.maxReferenceVideos} reference videos`)
      }
      body['referenceVideos'] = videos.map((video) => ({ type: 'video', uri: videoInput(video) }))
    }
    if (audios.length > 0) {
      if (spec.maxReferenceAudios === 0) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} does not accept reference audio`)
      }
      if (audios.length > spec.maxReferenceAudios) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} accepts at most ${spec.maxReferenceAudios} reference audios`)
      }
      body['referenceAudio'] = audios.map((audio) => ({ type: 'audio', uri: audioInput(audio) }))
    }
    return images.length + videos.length + audios.length > 0
  }

  function buildTextToVideo(request: VideoGenRequest, spec: RunwayModelSpec): Record<string, unknown> {
    const model = request.model ?? defaultModel
    const body: Record<string, unknown> = { model }
    const prompt = buildPrompt(request, spec)
    if (prompt) body['promptText'] = prompt
    if (spec.ratioKind === 'pixverse') {
      body['resolution'] = PIXVERSE_RESOLUTION_MAP[request.resolution] ?? '720p'
    } else if (spec.ratioKind === 'gen45') {
      const requested = request.aspectRatio === 'adaptive' ? '16:9' : request.aspectRatio
      body['ratio'] = GEN45_T2V_RATIOS[nearestAspectRatio(requested, Object.keys(GEN45_T2V_RATIOS))]
    } else if (spec.ratioKind === 'kling' || spec.ratioKind === 'happywan' || spec.ratioKind === 'seedance') {
      const ratio = ratioFor(spec, request.aspectRatio, request.resolution)
      if (ratio) body['ratio'] = ratio
    }
    body['duration'] = clampDuration(request.durationSec, spec.durationRange)
    if (spec.audio) {
      const audio = request.options.audio ?? true
      body['audio'] = audio
    }
    if (spec.seed && request.seed !== undefined) body['seed'] = request.seed

    const hasReferences = pushReferences(body, request, spec)
    if (spec.ratioKind === 'pixverse') {
      body['ratio'] = request.aspectRatio === 'adaptive'
        ? (hasReferences ? 'auto' : '16:9')
        : nearestAspectRatio(request.aspectRatio, [...PIXVERSE_ASPECT_RATIOS])
    }
    return body
  }

  function buildImageToVideo(request: VideoGenRequest, spec: RunwayModelSpec): Record<string, unknown> {
    const model = request.model ?? defaultModel
    const body: Record<string, unknown> = { model }
    const prompt = buildPrompt(request, spec)
    if (prompt) body['promptText'] = prompt

    const frames = frameEntries(request)
    if ((request.keyframes?.length ?? 0) > spec.maxFrames) {
      throw new VideoGenError('PROVIDER_ERROR', `${model} accepts at most ${spec.maxFrames} frame image(s)`)
    }
    const frameList = [frames.first, frames.last].filter(
      (item): item is { url?: string; frame?: VideoGenFrameRef } => Boolean(item),
    )
    const images = mergeImageInputs(request.referenceImageUrls, request.referenceImages)
    const videos = request.referenceVideos ?? []
    const audios = request.referenceAudios ?? []
    if (frames.last && !frames.first) {
      throw new VideoGenError('PROVIDER_ERROR', `${model} requires a first frame when a last frame is supplied`)
    }
    if (frames.last && !spec.lastFrame) {
      throw new VideoGenError('PROVIDER_ERROR', `${model} accepts only a first frame`)
    }
    if (frameList.length > 0 && images.length > 0) {
      throw new VideoGenError('PROVIDER_ERROR', 'runway does not allow first/last frames together with reference images')
    }
    if (frameList.length > 0 && spec.ratioKind === 'happywan' && (videos.length > 0 || audios.length > 0)) {
      throw new VideoGenError('PROVIDER_ERROR', 'happywan keyframe mode does not allow reference videos or audio')
    }
    if (frameList.length > spec.maxFrames) {
      throw new VideoGenError('PROVIDER_ERROR', `${model} accepts at most ${spec.maxFrames} frame image(s)`)
    }
    if (frameList.length > 0) {
      const entries = [
        ...(frames.first ? [{ uri: imageInput(frames.first), position: 'first' }] : []),
        ...(frames.last ? [{ uri: imageInput(frames.last), position: 'last' }] : []),
      ]
      body['promptImage'] = entries
    } else if (images.length > 0) {
      if (!spec.i2vReferences) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} does not accept reference images in image-to-video`)
      }
      if (images.length > spec.maxReferenceImages) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} accepts at most ${spec.maxReferenceImages} reference images`)
      }
      body['promptImage'] = images.map((input) => ({ uri: imageInput(input) }))
    } else {
      throw new VideoGenError('PROVIDER_ERROR', `${model} image-to-video requires a frame or reference image`)
    }

    if (spec.ratioKind === 'pixverse') {
      body['resolution'] = PIXVERSE_RESOLUTION_MAP[request.resolution] ?? '720p'
    } else if (spec.ratioKind === 'kling') {
      body['ratio'] = spec.autoRatios?.[request.resolution] ?? 'auto_1080p'
    } else if (spec.ratioKind === 'gen45') {
      const requested = request.aspectRatio === 'adaptive' ? '16:9' : request.aspectRatio
      body['ratio'] = GEN45_I2V_RATIOS[nearestAspectRatio(requested, Object.keys(GEN45_I2V_RATIOS))]
    } else {
      const ratio = ratioFor(spec, request.aspectRatio, request.resolution)
      if (ratio) body['ratio'] = ratio
    }
    body['duration'] = clampDuration(request.durationSec, spec.durationRange)
    if (spec.audio) body['audio'] = request.options.audio ?? true
    if (spec.seed && request.seed !== undefined) body['seed'] = request.seed

    if (videos.length > 0) {
      if (!spec.i2vReferenceVideos) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} does not accept reference videos in image-to-video`)
      }
      if (videos.length > spec.maxReferenceVideos) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} accepts at most ${spec.maxReferenceVideos} reference videos`)
      }
      body['referenceVideos'] = videos.map((video) => ({ type: 'video', uri: videoInput(video) }))
    }
    if (audios.length > 0) {
      if (!spec.i2vReferenceAudio) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} does not accept reference audio in image-to-video`)
      }
      if (audios.length > spec.maxReferenceAudios) {
        throw new VideoGenError('PROVIDER_ERROR', `${model} accepts at most ${spec.maxReferenceAudios} reference audios`)
      }
      body['referenceAudio'] = audios.map((audio) => ({ type: 'audio', uri: audioInput(audio) }))
    }
    return body
  }

  return {
    id: 'runway',
    defaultModel,
    models: RUNWAY_VIDEO_MODELS,
    capabilities: capabilitiesFor(defaultModel),
    capabilitiesFor,

    async generate(request): Promise<VideoGenResult> {
      const model = request.model ?? defaultModel
      const spec = specFor(model)
      const body =
        request.mode === 'image_to_video'
          ? buildImageToVideo(request, spec)
          : buildTextToVideo(request, spec)
      const endpoint = request.mode === 'image_to_video' ? 'image_to_video' : 'text_to_video'
      const res = await fetchFn(`${base}/v1/${endpoint}`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
      })
      const json = (await res.json().catch(() => ({}))) as SubmitResponse
      if (!res.ok || !json.id) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `runway submit ${res.status}: ${json.error ?? json.message ?? res.statusText}`.trim(),
        )
      }
      return { kind: 'pending', providerTaskId: json.id }
    },

    async checkTask(providerTaskId): Promise<VideoGenResult> {
      const res = await fetchFn(`${base}/v1/tasks/${encodeURIComponent(providerTaskId)}`, {
        headers: headers(),
      })
      const json = (await res.json().catch(() => ({}))) as TaskResponse
      if (!res.ok) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `runway poll ${res.status}: ${json.error ?? json.message ?? res.statusText}`.trim(),
        )
      }
      if (json.status === 'SUCCEEDED') {
        const urls = Array.isArray(json.output) ? json.output : []
        if (urls.length === 0) {
          throw new VideoGenError('PROVIDER_ERROR', 'runway task succeeded but returned no output')
        }
        const videos: GeneratedVideo[] = []
        for (const url of urls) {
          const response = await fetchFn(url)
          if (!response.ok) {
            throw new VideoGenError('PROVIDER_ERROR', `runway result download failed (${response.status})`)
          }
          videos.push({
            data: Buffer.from(await response.arrayBuffer()),
            mimeType: response.headers.get('content-type') ?? 'video/mp4',
          })
        }
        return { kind: 'completed', videos }
      }
      if (json.status === 'FAILED' || json.status === 'CANCELLED' || json.status === 'CANCELED') {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `runway task ${json.status}: ${json.failure ?? json.failureCode ?? json.error ?? json.message ?? ''}`.trim(),
        )
      }
      return { kind: 'pending', providerTaskId }
    },
  }
}
