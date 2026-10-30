import { ImageGenError } from '../errors.js'
import type {
  ImageGenCapabilities,
  ImageGenProvider,
  ImageGenRequest,
  ImageGenResult,
} from '../types.js'
import { formatRatio, KLING_RATIOS, nearestRatio } from '../size.js'

const CAPABILITIES: ImageGenCapabilities = {
  modes: ['text_to_image', 'image_to_image'],
  sizeHandling: 'enum-ratios',
  maxReferences: 10,
  supports: { seed: false, negativePrompt: false, watermark: true, mask: false, series: true },
  execution: 'async',
}

export type KlingProviderConfig = {
  apiKey: string
  /** Official Kling endpoint: https://api-beijing.klingai.com (or api-singapore). */
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

const DEFAULT_BASE = 'https://api-beijing.klingai.com'
const DEFAULT_MODEL = 'kling-v3-omni'

type SubmitResponse = {
  code?: number
  message?: string
  data?: { task_id?: string; task_status?: string }
}

type PollResponse = {
  code?: number
  message?: string
  data?: {
    task_id?: string
    task_status?: string
    task_status_msg?: string
    task_result?: {
      images?: { index?: number; url?: string; watermark_url?: string }[]
      series_images?: { index?: number; url?: string; watermark_url?: string }[]
    }
  }
}

function resolutionFor(request: ImageGenRequest): '1k' | '2k' | '4k' {
  const longest = Math.max(request.size.width, request.size.height)
  if (longest >= 3200) return '4k'
  if (longest >= 1536) return '2k'
  return '1k'
}

function resultUrls(data: PollResponse['data']): string[] {
  const result = data?.task_result
  const urls = [
    ...(result?.images ?? []).map((image) => image.url),
    ...(result?.series_images ?? []).map((image) => image.url),
  ].filter((url): url is string => typeof url === 'string' && url !== '')
  return [...new Set(urls)]
}

/**
 * Kling Image 3.0 Omni via the official Kling API (not 阿里云百炼).
 *
 *   POST {base}/v1/images/omni-image           → data.task_id
 *   GET  {base}/v1/images/omni-image/{task_id} → data.task_status / task_result
 *
 * Omni supports text-to-image, up to 10 reference images, single/series output
 * and 1k/2k/4k. Reference images are URL-only here because the image-gen
 * service only supplies public URLs (IMAGE_GEN_PUBLIC_BASE_URL); the official
 * API also accepts raw Base64, which could be wired later.
 */
export function createKlingProvider(config: KlingProviderConfig): ImageGenProvider {
  const base = (config.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? DEFAULT_MODEL

  const headers = () => ({
    'content-type': 'application/json',
    authorization: `Bearer ${config.apiKey}`,
  })

  return {
    id: 'kling',
    capabilities: CAPABILITIES,

    async generate(request): Promise<ImageGenResult> {
      if (request.mask) throw new ImageGenError('INVALID_REQUEST', 'kling does not support mask editing')
      if (request.references.length > 0 && (!request.referenceUrls || request.referenceUrls.length === 0)) {
        throw new ImageGenError(
          'PROVIDER_ERROR',
          'kling reference images require reachable URLs: set IMAGE_GEN_PUBLIC_BASE_URL to a public address of this server',
        )
      }
      const refs = (request.referenceUrls ?? []).slice(0, CAPABILITIES.maxReferences)
      const series = request.options.series === true
      const count = Math.min(Math.max(request.n, 1), 9)
      const body: Record<string, unknown> = {
        model_name: request.model ?? defaultModel,
        prompt: request.prompt,
        ...(refs.length > 0 ? { image_list: refs.map((image) => ({ image })) } : {}),
        resolution: resolutionFor(request),
        aspect_ratio: formatRatio(nearestRatio(request.size, KLING_RATIOS)),
        watermark_info: { enabled: request.options.watermark ?? false },
        ...(series
          ? { result_type: 'series', series_amount: Math.min(Math.max(count, 2), 9) }
          : { result_type: 'single', n: count }),
      }
      const res = await fetchFn(`${base}/v1/images/omni-image`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
      })
      const json = (await res.json()) as SubmitResponse
      const taskId = json.data?.task_id
      if (!res.ok || json.code !== 0 || !taskId) {
        throw new ImageGenError(
          'PROVIDER_ERROR',
          `kling submit ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}`.trim(),
        )
      }
      return { kind: 'pending', providerTaskId: taskId }
    },

    async checkTask(providerTaskId): Promise<ImageGenResult> {
      const res = await fetchFn(`${base}/v1/images/omni-image/${encodeURIComponent(providerTaskId)}`, {
        headers: headers(),
      })
      const json = (await res.json()) as PollResponse
      if (!res.ok || (json.code !== undefined && json.code !== 0)) {
        throw new ImageGenError(
          'PROVIDER_ERROR',
          `kling poll ${res.status}: ${json.code ?? ''} ${json.message ?? res.statusText}`.trim(),
        )
      }
      const status = json.data?.task_status
      if (status === 'succeed') {
        const urls = resultUrls(json.data)
        if (urls.length === 0) throw new ImageGenError('PROVIDER_ERROR', 'kling task succeeded but returned no image urls')
        // Result URLs are time-limited — download immediately.
        const images = await Promise.all(
          urls.map(async (url) => {
            const r = await fetchFn(url)
            if (!r.ok) throw new ImageGenError('PROVIDER_ERROR', `kling result download failed (${r.status})`)
            const mimeType = r.headers.get('content-type') ?? 'image/png'
            return { data: Buffer.from(await r.arrayBuffer()), mimeType }
          }),
        )
        return { kind: 'completed', images }
      }
      if (status === 'failed') {
        const message = json.data?.task_status_msg ?? json.message ?? ''
        throw new ImageGenError('PROVIDER_ERROR', `kling task failed: ${message}`.trim())
      }
      // submitted / processing
      return { kind: 'pending', providerTaskId }
    },
  }
}
