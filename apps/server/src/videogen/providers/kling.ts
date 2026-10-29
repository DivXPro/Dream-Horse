import { VideoGenError } from '../errors.js'
import { clampDuration, KLING_VIDEO_RESOLUTIONS, mapResolution, nearestAspectRatio } from '../map.js'
import { createKlingResources } from './klingResources.js'
import type {
  VideoGenCapabilities,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResult,
} from '../types.js'

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['21:9', '16:9', '9:16', '1:1'],
  durationRange: [3, 30],
  resolutions: ['720p', '1080p'],
  maxFrames: 2,
  frameInput: 'url',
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
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://api-beijing.klingai.com'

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
 * Kling 4.0 via the official Kling API (API-key auth, model in the path).
 *
 * Lifecycle:
 *   POST /text-to-video/kling-4.0 | /image-to-video/kling-4.0 |
 *        /omni-video/kling-4.0            → data.id
 *   GET  /tasks?task_ids=<id>              → data[] with status and outputs
 *   succeeded → outputs[type=video].url (30-day retention, downloaded at once)
 *
 * Reference images/videos travel as public URLs (request.frameUrls /
 * keyframeUrls / reference*Urls), so a local/NAT deployment still needs
 * VIDEO_GEN_PUBLIC_BASE_URL.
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

  function keyframeUrls(request: VideoGenRequest): string[] {
    const urls = [...(request.keyframeUrls ?? [])].filter((url) => url !== '')
    if (urls.length > 0) return urls
    // Direct adapter callers may only provide first/last frame URLs.
    const fallback = request.frameUrls ?? {}
    if (fallback.first) urls.push(fallback.first)
    if (fallback.last) urls.push(fallback.last)
    return urls
  }

  function assertUrlsPresent(request: VideoGenRequest, urls: string[]) {
    const message =
      'kling reference frames require reachable URLs: set VIDEO_GEN_PUBLIC_BASE_URL (or IMAGE_GEN_PUBLIC_BASE_URL) to a public address of this server'
    const hasFrameBytes =
      (request.keyframes?.length ?? 0) > 0 || Boolean(request.firstFrame) || Boolean(request.lastFrame)
    if (hasFrameBytes && urls.length === 0) throw new VideoGenError('PROVIDER_ERROR', message)
    if ((request.referenceImages?.length ?? 0) > 0 && (request.referenceImageUrls?.length ?? 0) === 0) {
      throw new VideoGenError('PROVIDER_ERROR', message)
    }
  }

  function buildPrompt(request: VideoGenRequest): string {
    let prompt = request.prompt
    const negative = request.options.negativePrompt?.trim()
    if (negative) prompt += `\n\nAvoid: ${negative}`

    const legend: string[] = []
    ;(request.referenceImageUrls ?? []).forEach((_, index) => {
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
      legend.push(`@voice_${index + 1}=${voice.label ?? `音色 ${index + 1}`}`)
    })
    if (legend.length > 0) prompt += `\n\n参考素材：${legend.join('；')}。`
    return prompt
  }

  function buildContents(request: VideoGenRequest, urls: string[]): Record<string, unknown>[] {
    const contents: Record<string, unknown>[] = [{ type: 'prompt', text: buildPrompt(request) }]

    const count = urls.length
    urls.forEach((url, index) => {
      const type =
        count === 1 || index === 0
          ? 'first_frame'
          : index === count - 1
            ? 'last_frame'
            : 'middle_frame'
      contents.push({ type, url, id: `kf_${index + 1}` })
    })

    ;(request.referenceImageUrls ?? []).forEach((url, index) => {
      contents.push({ type: 'refer_image', url, id: `image_${index + 1}` })
    })

    let featureIndex = 0
    for (const video of request.referenceVideos ?? []) {
      if (video.role === 'edit') {
        contents.push({ type: 'base_video', url: video.url, id: 'base_1' })
      } else {
        featureIndex += 1
        contents.push({ type: 'feature_video', url: video.url, id: `video_${featureIndex}` })
      }
    }

    ;(request.subjects ?? []).forEach((subject, index) => {
      contents.push({ type: 'element', element_id: subject.id, id: `element_${index + 1}` })
    })
    ;(request.voices ?? []).forEach((voice, index) => {
      contents.push({ type: 'voice', voice_id: voice.id, id: `voice_${index + 1}` })
    })

    return contents
  }

  return {
    id: 'kling-video',
    capabilities: CAPABILITIES,
    resources: createKlingResources({ apiKey: config.apiKey, baseUrl: base, fetchFn }),

    async generate(request): Promise<VideoGenResult> {
      const urls = keyframeUrls(request)
      const hasFrames = urls.length > 0
      const hasOmni =
        (request.referenceImageUrls?.length ?? 0) > 0 ||
        (request.referenceVideos?.length ?? 0) > 0 ||
        (request.subjects?.length ?? 0) > 0 ||
        (request.voices?.length ?? 0) > 0

      assertUrlsPresent(request, urls)

      const settings: Record<string, unknown> = {
        resolution: mapResolution(request.resolution, KLING_VIDEO_RESOLUTIONS),
        duration: clampDuration(request.durationSec, CAPABILITIES.durationRange),
      }
      if (hasOmni && !request.aspectRatioExplicit && hasFrames) {
        settings['aspect_ratio'] = 'adaptive'
      } else if (!hasFrames || hasOmni) {
        // text-to-video, or omni with an explicit ratio / no keyframes.
        settings['aspect_ratio'] = nearestAspectRatio(request.aspectRatio, CAPABILITIES.aspectRatios)
      }

      const options = {
        watermark_info: { enabled: request.options.watermark ?? false },
      }

      const endpoint = hasOmni
        ? '/omni-video/kling-4.0'
        : hasFrames
          ? '/image-to-video/kling-4.0'
          : '/text-to-video/kling-4.0'
      const payload = hasFrames || hasOmni
        ? { contents: buildContents(request, urls), settings, options }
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
