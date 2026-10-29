import { VideoGenError } from '../errors.js'
import { clampDuration, mapResolution, nearestAspectRatio, SEEDANCE_RESOLUTIONS } from '../map.js'
import type {
  VideoGenCapabilities,
  VideoGenProvider,
  VideoGenRequest,
  VideoGenResult,
} from '../types.js'

const CAPABILITIES: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
  durationRange: [4, 30],
  // Seedance 2.5 caps at 1080p; 4K belongs to the 2.0 series.
  resolutions: ['480p', '720p', '1080p'],
  maxFrames: 2,
  frameInput: 'url',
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
const DEFAULT_MODEL = 'doubao-seedance-2-5-260628'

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
 * 字节 Seedance 2.5 via 火山方舟 (Ark content-generation tasks).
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
 * Frames and reference assets travel as public URLs (request.frameUrls /
 * keyframeUrls / reference*Urls), so a local/NAT deployment needs
 * VIDEO_GEN_PUBLIC_BASE_URL.
 */
export function createSeedanceVideoProvider(config: SeedanceProviderConfig): VideoGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? DEFAULT_MODEL

  const headers = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
  })

  function keyframeUrls(request: VideoGenRequest): string[] {
    const urls = [...(request.keyframeUrls ?? [])].filter((url) => url !== '')
    if (urls.length > 0) return urls
    const fallback = request.frameUrls ?? {}
    if (fallback.first) urls.push(fallback.first)
    if (fallback.last) urls.push(fallback.last)
    return urls
  }

  function buildPrompt(request: VideoGenRequest): string {
    let prompt = request.prompt
    const legend: string[] = []
    ;(request.referenceImageUrls ?? []).forEach((_, index) => {
      legend.push(`@image${index + 1}=${request.referenceImageLabels?.[index] ?? `参考图 ${index + 1}`}`)
    })
    ;(request.referenceVideos ?? []).forEach((video, index) => {
      legend.push(`@video${index + 1}=${video.label ?? `参考视频 ${index + 1}`}`)
    })
    ;(request.referenceAudios ?? []).forEach((audio, index) => {
      legend.push(`@audio${index + 1}=${audio.label ?? `参考音频 ${index + 1}`}`)
    })
    if (legend.length > 0) prompt += `\n\n参考素材：${legend.join('；')}。`
    const negative = request.options.negativePrompt?.trim()
    if (negative) prompt += `\n\nAvoid: ${negative}`
    return prompt
  }

  function buildContent(request: VideoGenRequest, urls: string[]): Record<string, unknown>[] {
    const hasReferences =
      (request.referenceImageUrls?.length ?? 0) > 0 ||
      (request.referenceVideos?.length ?? 0) > 0 ||
      (request.referenceAudios?.length ?? 0) > 0

    if (hasReferences && urls.length > 0) {
      throw new VideoGenError(
        'PROVIDER_ERROR',
        'seedance does not allow first/last frames together with all-modal references',
      )
    }

    const content: Record<string, unknown>[] = [{ type: 'text', text: buildPrompt(request) }]
    if (hasReferences) {
      ;(request.referenceImageUrls ?? []).forEach((url) => {
        content.push({ type: 'image_url', image_url: { url }, role: 'reference_image' })
      })
      ;(request.referenceVideos ?? []).forEach((video) => {
        content.push({ type: 'video_url', video_url: { url: video.url }, role: 'reference_video' })
      })
      ;(request.referenceAudios ?? []).forEach((audio) => {
        content.push({ type: 'audio_url', audio_url: { url: audio.url }, role: 'reference_audio' })
      })
      return content
    }

    if (urls.length > 2) {
      throw new VideoGenError('PROVIDER_ERROR', 'seedance accepts at most two keyframes (first/last)')
    }
    if (urls[0]) content.push({ type: 'image_url', image_url: { url: urls[0] }, role: 'first_frame' })
    if (urls[1]) content.push({ type: 'image_url', image_url: { url: urls[1] }, role: 'last_frame' })
    return content
  }

  function assertUrls(request: VideoGenRequest, urls: string[]) {
    const message =
      'seedance reference frames require reachable URLs: set VIDEO_GEN_PUBLIC_BASE_URL (or IMAGE_GEN_PUBLIC_BASE_URL) to a public address of this server'
    const hasFrameBytes = (request.keyframes?.length ?? 0) > 0 || Boolean(request.firstFrame) || Boolean(request.lastFrame)
    if (hasFrameBytes && urls.length === 0) throw new VideoGenError('PROVIDER_ERROR', message)
    if ((request.referenceImages?.length ?? 0) > 0 && (request.referenceImageUrls?.length ?? 0) === 0) {
      throw new VideoGenError('PROVIDER_ERROR', message)
    }
  }

  return {
    id: 'seedance',
    capabilities: CAPABILITIES,

    async generate(request): Promise<VideoGenResult> {
      const urls = keyframeUrls(request)
      assertUrls(request, urls)

      const operation = request.videoOperation ?? 'generate'
      const hasReferences =
        (request.referenceImageUrls?.length ?? 0) > 0 ||
        (request.referenceVideos?.length ?? 0) > 0 ||
        (request.referenceAudios?.length ?? 0) > 0
      if ((operation === 'edit' || operation === 'extend') && (request.referenceVideos?.length ?? 0) === 0) {
        throw new VideoGenError('PROVIDER_ERROR', `seedance ${operation} requires a reference video`)
      }

      const content = buildContent(request, urls)
      const hasFrames = urls.length > 0
      // Ark requires adaptive ratio for edit/extend and first/last-frame tasks.
      const ratio =
        operation !== 'generate' || hasFrames
          ? 'adaptive'
          : request.aspectRatio === 'adaptive'
            ? 'adaptive'
            : nearestAspectRatio(request.aspectRatio, CAPABILITIES.aspectRatios)

      const body: Record<string, unknown> = {
        model: request.model ?? defaultModel,
        content,
        ratio,
        duration: operation === 'edit' ? -1 : clampDuration(request.durationSec, CAPABILITIES.durationRange),
        resolution: mapResolution(request.resolution, SEEDANCE_RESOLUTIONS),
        generate_audio: request.options.audio ?? false,
        watermark: request.options.watermark ?? false,
        camera_fixed: request.options.cameraFixed ?? false,
      }
      if (request.seed !== undefined) body['seed'] = request.seed
      if (operation === 'edit' || operation === 'extend') {
        body['omni_reference_task_type'] = operation
      } else if (hasReferences) {
        body['omni_reference_task_type'] = 'reference'
      }

      const res = await fetchFn(`${base}/api/v3/contents/generations/tasks`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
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
