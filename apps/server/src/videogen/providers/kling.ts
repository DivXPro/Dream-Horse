import { VideoGenError } from '../errors.js'
import {
  clampDuration,
  KLING_45_RESOLUTIONS,
  KLING_VIDEO_RESOLUTIONS,
  mapResolution,
  nearestAspectRatio,
} from '../map.js'
import { KLING_VIDEO_MODELS } from '../models.js'
import { compileKlingPrompt } from '../prompt/klingCompiler.js'
import { computeProviderConfigHash } from '../subjects.js'
import { createKlingResources } from './klingResources.js'
import type {
  VideoGenCapabilities,
  VideoGenFrameRef,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResult,
  VideoGenVideoRef,
} from '../types.js'

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['21:9', '16:9', '9:16', '1:1'],
  durationRange: [3, 30],
  resolutions: ['720p', '1080p'],
  maxFrames: 2,
  // Kling accepts raw Base64; this provider always prefers it for images.
  frameInput: 'bytes',
  preferInlineImages: true,
  // Kling 4.0 Omni accepts video references as URL or raw Base64.
  referenceVideoInput: 'bytes',
  supports: {
    seed: false,
    negativePrompt: false,
    watermark: true,
    audio: true,
    cameraFixed: false,
    lastFrame: true,
    keyframes: true,
    videoEdit: true,
    videoExtend: false,
    mixedReferences: true,
  },
  execution: 'async',
  // Kling custom-voice samples keep the original 3 MB ceiling.
  voiceSampleMaxBytes: 3 * 1024 * 1024,
  // Kling 4.0 limits (official docs, 2026-10).
  maxKeyframes: 10,
  maxReferenceImages: 10,
  maxReferenceVideos: 5,
  maxReferenceAudios: 0,
  maxSubjects: 7,
  maxVoices: 3,
  maxTotalImages: 10,
  maxTotalReferences: 15,
}

export type KlingVideoProviderConfig = {
  apiKey: string
  /**
   * Kling region endpoint. China: https://api-beijing.klingai.com
   * Overseas: https://api-singapore.klingai.com
   */
  baseUrl?: string
  /** Optional restriction for `trial_url` download hosts (comma-separated env). */
  voicePreviewHosts?: string[]
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://api-beijing.klingai.com'
const DEFAULT_MODEL = KLING_VIDEO_MODELS[0].id

const FLASH_CAPABILITIES: VideoGenCapabilities = {
  ...CAPABILITIES,
  durationRange: [3, 20],
  resolutions: ['720p'],
  maxFrames: 1,
  maxKeyframes: 0,
  maxVoices: 0,
  supports: { ...CAPABILITIES.supports, lastFrame: false, keyframes: false },
}

const KLING_45_MODEL = 'kling-4.5-preview'

const KLING_45_CAPABILITIES: VideoGenCapabilities = {
  ...CAPABILITIES,
  aspectRatios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'],
  durationRange: [3, 45],
  resolutions: ['480p', '1080p'],
  supports: {
    ...CAPABILITIES.supports,
    audio: false,
    keyframes: true,
    videoEdit: false,
    videoExtend: false,
    mixedReferences: false,
  },
  maxKeyframes: 2,
  maxReferenceImages: 0,
  maxReferenceVideos: 0,
  maxReferenceAudios: 0,
  maxSubjects: 0,
  maxVoices: 0,
  maxTotalImages: 0,
  maxTotalReferences: 0,
}

function capabilitiesFor(model: string = DEFAULT_MODEL): VideoGenCapabilities {
  if (model === DEFAULT_MODEL) return FLASH_CAPABILITIES
  if (model === KLING_45_MODEL) return KLING_45_CAPABILITIES
  return CAPABILITIES
}

type CreateTaskResponse = {
  code?: number
  message?: string
  request_id?: string
  data?: { id?: string; status?: string }
}

type TaskOutput = {
  type?: string
  id?: string
  url?: string
  duration?: string | number
}

type TaskRecord = {
  id?: string
  status?: string
  message?: string
  outputs?: TaskOutput[]
}

type TaskListResponse = {
  code?: number
  message?: string
  request_id?: string
  data?: TaskRecord[]
}

/** True for the success envelope (Kling omits `code` on some gateways). */
function isOk(code: number | undefined): boolean {
  return code === undefined || code === 0
}

/**
 * Kling 4 Flash (Standard) / 4.0 (Pro) via the official Kling API
 * (API-key auth, model in the path).
 *
 * Lifecycle:
 *   POST /text-to-video/<model> | /image-to-video/<model> |
 *        /omni-video/<model>                       → data.id
 *   GET  /tasks?task_ids=<id>              → data[] with status and outputs
 *   succeeded → outputs[type=video].url (30-day retention, downloaded at once)
 *
 * Images, frames and 4.0 Omni video references always prefer inline raw
 * Base64 (Kling: no data: prefix); public URLs remain only as a fallback.
 *
 * The adapter chooses the endpoint from the neutral request:
 *   any Omni material → /omni-video; frames only → /image-to-video; else text.
 */
export function createKlingVideoProvider(config: KlingVideoProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch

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

  /**
   * Kling accepts an image as a public URL or as raw Base64 (no data: prefix).
   * Inline bytes win so image inputs never depend on a public URL.
   */
  function imageValue(input: { url?: string; frame?: VideoGenFrameRef }): string {
    if (input.frame) return input.frame.data.toString('base64')
    if (input.url) return input.url
    throw new VideoGenError('PROVIDER_ERROR', 'kling image input requires bytes or a reachable URL')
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

  /**
   * Kling 4.0 Omni accepts a video as a public URL or as raw Base64 (no
   * data: prefix). Reference videos are small enough to inline, so bytes win
   * and URLs remain only as a fallback.
   */
  function videoValue(video: VideoGenVideoRef): string {
    if (video.data) return video.data.toString('base64')
    if (video.url) return video.url
    throw new VideoGenError('PROVIDER_ERROR', 'kling reference video requires bytes or a reachable URL')
  }

  function buildPrompt(request: VideoGenRequest): string {
    if (request.compiled) return request.compiled.prompt
    let prompt = request.prompt
    const negative = request.options.negativePrompt?.trim()
    if (negative) prompt += `\n\nAvoid: ${negative}`

    const legend: string[] = []
    referenceImageInputs(request).forEach((_, index) => {
      legend.push(`@image_${index + 1}=${request.referenceImageLabels?.[index] ?? `参考图 ${index + 1}`}`)
    })
    let featureIndex = 0
    for (const video of request.referenceVideos ?? []) {
      if (video.role === 'edit') {
        legend.push(`@base_1=${video.label ?? '待编辑视频'}`)
      } else {
        featureIndex += 1
        legend.push(`@video_${featureIndex}=${video.label ?? `参考视频 ${featureIndex}`}`)
      }
    }
    ;(request.subjects ?? []).forEach((subject, index) => {
      legend.push(`@element_${index + 1}=${subject.label ?? `主体 ${index + 1}`}`)
    })
    ;(request.voices ?? []).forEach((voice, index) => {
      legend.push(`@${index + 1}=${voice.label ?? `音色 ${index + 1}`}`)
    })
    if (legend.length > 0) prompt += `\n\n参考素材：${legend.join('；')}。`
    return prompt
  }

  function buildContents(
    request: VideoGenRequest,
    keyframes: { url?: string; frame?: VideoGenFrameRef }[],
  ): Record<string, unknown>[] {
    const contents: Record<string, unknown>[] = [{ type: 'prompt', text: buildPrompt(request) }]

    keyframes.forEach((input, index) => {
      const type =
        keyframes.length === 1 || index === 0
          ? 'first_frame'
          : index === keyframes.length - 1
            ? 'last_frame'
            : 'middle_frame'
      contents.push({ type, url: imageValue(input), id: `kf_${index + 1}` })
    })

    referenceImageInputs(request).forEach((input, index) => {
      contents.push({ type: 'refer_image', url: imageValue(input), id: `image_${index + 1}` })
    })

    let featureIndex = 0
    for (const video of request.referenceVideos ?? []) {
      if (video.role === 'edit') {
        contents.push({ type: 'base_video', url: videoValue(video), id: 'base_1' })
      } else {
        featureIndex += 1
        contents.push({ type: 'feature_video', url: videoValue(video), id: `video_${featureIndex}` })
      }
    }

    ;(request.subjects ?? []).forEach((subject, index) => {
      const id = request.compiled?.elements[index]?.index ?? index + 1
      contents.push({ type: 'element', element_id: subject.id, id: `element_${id}` })
    })
    ;(request.voices ?? []).forEach((voice, index) => {
      contents.push({
        type: 'voice',
        voice_id: voice.id,
        id: request.compiled?.voices[index]?.slot ?? String(index + 1),
      })
    })

    return contents
  }

  return {
    id: 'kling-video',
    defaultModel: DEFAULT_MODEL,
    configHash: computeProviderConfigHash({
      providerId: 'kling-video',
      baseUrl: base,
      credential: config.apiKey,
    }),
    capabilities: FLASH_CAPABILITIES,
    capabilitiesFor,
    resources: createKlingResources({
      apiKey: config.apiKey,
      baseUrl: base,
      ...(config.voicePreviewHosts ? { voicePreviewHosts: config.voicePreviewHosts } : {}),
      fetchFn,
    }),

    compilePrompt(request) {
      const labelName = (label: string | undefined, fallback: string) =>
        label?.match(/「([^」]+)」/)?.[1] ?? label ?? fallback
      const negative = request.options.negativePrompt?.trim()
      const prompt = negative ? `${request.prompt}\n\nAvoid: ${negative}` : request.prompt
      const caps = capabilitiesFor(request.model)
      return compileKlingPrompt({
        prompt,
        elements: (request.subjects ?? []).map((subject, index) => ({
          id: subject.id,
          name: labelName(subject.label, `主体 ${index + 1}`),
          ...(subject.label ? { label: subject.label } : {}),
          ...(subject.purpose ? { purpose: subject.purpose } : {}),
          ...(subject.scope ? { scope: subject.scope } : {}),
        })),
        images: referenceImageInputs(request).map((_, index) => ({
          id: `image_${index + 1}`,
          label: request.referenceImageLabels?.[index] ?? `参考图 ${index + 1}`,
          purpose: request.referenceImageUsages?.[index]?.purpose ?? '外观参考',
          scope: request.referenceImageUsages?.[index]?.scope ?? '全片',
        })),
        videos: (request.referenceVideos ?? []).map((video, index) => ({
          id: `video_${index + 1}`,
          label: video.label ?? `参考视频 ${index + 1}`,
          role: video.role,
        })),
        voices: (request.voices ?? []).map((voice, index) => ({
          id: voice.id,
          label: voice.label ?? `音色 ${index + 1}`,
        })),
        limits: {
          ...(caps.maxSubjects !== undefined ? { maxElements: caps.maxSubjects } : {}),
          ...(caps.maxVoices !== undefined ? { maxVoices: caps.maxVoices } : {}),
          ...(caps.maxReferenceImages !== undefined
            ? { maxImages: caps.maxReferenceImages }
            : {}),
          ...(caps.maxReferenceVideos !== undefined
            ? { maxVideos: caps.maxReferenceVideos }
            : {}),
          ...(caps.maxTotalReferences !== undefined
            ? { maxTotal: caps.maxTotalReferences }
            : {}),
        },
      })
    },

    async generate(request): Promise<VideoGenResult> {
      const model = request.model ?? DEFAULT_MODEL
      const caps = capabilitiesFor(model)
      const isKling45 = model === KLING_45_MODEL
      const hasFirstFrame = Boolean(request.firstFrame || request.frameUrls?.first)
      const hasLastFrame = Boolean(request.lastFrame || request.frameUrls?.last)
      if (hasLastFrame && !hasFirstFrame) {
        throw new VideoGenError('INVALID_REQUEST', `${model} requires a first frame when a last frame is supplied`)
      }
      const keyframes = keyframeInputs(request)
      const hasFrames = keyframes.length > 0
      if (!caps.supports.keyframes && (keyframes.length > caps.maxFrames || request.lastFrame || request.frameUrls?.last)) {
        throw new VideoGenError('INVALID_REQUEST', `${model} accepts only a first frame`)
      }
      const hasOmni =
        (request.referenceImageUrls?.length ?? 0) > 0 ||
        (request.referenceImages?.length ?? 0) > 0 ||
        (request.referenceVideos?.length ?? 0) > 0 ||
        (request.referenceAudios?.length ?? 0) > 0 ||
        (request.subjects?.length ?? 0) > 0 ||
        (request.voices?.length ?? 0) > 0
      if (isKling45 && hasOmni) {
        throw new VideoGenError('INVALID_REQUEST', `${model} does not support reference images, videos or subjects`)
      }

      const settings: Record<string, unknown> = {
        resolution:
          model === DEFAULT_MODEL
            ? '720p'
            : mapResolution(request.resolution, isKling45 ? KLING_45_RESOLUTIONS : KLING_VIDEO_RESOLUTIONS),
        duration: clampDuration(request.durationSec, caps.durationRange),
      }
      if (hasOmni && !request.aspectRatioExplicit && hasFrames) {
        settings['aspect_ratio'] = 'adaptive'
      } else if (!hasFrames || hasOmni) {
        // text-to-video, or omni with an explicit ratio / no keyframes.
        const selectableRatios = caps.aspectRatios.filter((ratio) => ratio !== 'adaptive')
        settings['aspect_ratio'] =
          request.aspectRatio === 'adaptive' && caps.aspectRatios.includes('adaptive')
            ? 'adaptive'
            : nearestAspectRatio(request.aspectRatio, selectableRatios)
      }

      const options = {
        watermark_info: { enabled: request.options.watermark ?? false },
      }

      const modelPath = encodeURIComponent(model)
      const endpoint = hasOmni
        ? `/omni-video/${modelPath}`
        : hasFrames
          ? `/image-to-video/${modelPath}`
          : `/text-to-video/${modelPath}`
      const payload = hasFrames || hasOmni
        ? { contents: buildContents(request, keyframes), settings, options }
        : { prompt: buildPrompt(request), settings, options }

      const res = await fetchFn(`${base}${endpoint}`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(payload),
      })
      const json = (await res.json().catch(() => ({}))) as CreateTaskResponse
      const taskId = json.data?.id
      if (!res.ok || !isOk(json.code) || !taskId) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `kling video submit ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}${json.request_id ? ` (request_id ${json.request_id})` : ''}`.trim(),
        )
      }
      return { kind: 'pending', providerTaskId: taskId }
    },

    async checkTask(providerTaskId): Promise<VideoGenResult> {
      const res = await fetchFn(`${base}/tasks?task_ids=${encodeURIComponent(providerTaskId)}`, {
        headers: headers(),
      })
      const json = (await res.json().catch(() => ({}))) as TaskListResponse
      if (!res.ok || !isOk(json.code)) {
        throw new VideoGenError(
          'PROVIDER_ERROR',
          `kling video poll ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}${json.request_id ? ` (request_id ${json.request_id})` : ''}`.trim(),
        )
      }
      const task = json.data?.find((item) => item.id === providerTaskId) ?? json.data?.[0]
      if (!task) {
        throw new VideoGenError('PROVIDER_ERROR', `kling video task ${providerTaskId} not found in the query response`)
      }

      const status = task.status
      if (status === 'succeeded' || status === 'succeed') {
        const output = task.outputs?.find((item) => item.type === 'video' && item.url)
        if (!output?.url) {
          throw new VideoGenError('PROVIDER_ERROR', 'kling video task succeeded but returned no video output')
        }
        // Result URLs are time-limited — download immediately.
        const r = await fetchFn(output.url)
        if (!r.ok) throw new VideoGenError('PROVIDER_ERROR', `kling video result download failed (${r.status})`)
        const mimeType = r.headers.get('content-type') ?? 'video/mp4'
        const rawDuration = output.duration
        const seconds =
          typeof rawDuration === 'number'
            ? rawDuration
            : typeof rawDuration === 'string' && rawDuration !== ''
              ? Number.parseFloat(rawDuration)
              : Number.NaN
        const durationMs = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : undefined
        return {
          kind: 'completed',
          videos: [{ data: Buffer.from(await r.arrayBuffer()), mimeType, ...(durationMs ? { durationMs } : {}) }],
        }
      }
      if (status === 'failed') {
        throw new VideoGenError('PROVIDER_ERROR', `kling video task failed: ${task.message ?? 'unknown error'}`)
      }
      // submitted / processing
      return { kind: 'pending', providerTaskId }
    },
  }
}
