import { ImageGenError } from '../errors.js'
import type {
  ImageGenCapabilities,
  ImageGenProvider,
  ImageGenRequest,
} from '../types.js'
import { formatRatio, MINIMAX_RATIOS, nearestRatio } from '../size.js'

const CAPABILITIES: ImageGenCapabilities = {
  modes: ['text_to_image', 'image_to_image'],
  sizeHandling: 'enum-ratios',
  // MiniMax image-01 只接受 1 张主体参考图;多传会返回 HTTP 200 +
  // "invalid params, image_reference must be one"(base_resp 业务错误)。
  maxReferences: 1,
  supports: { seed: true, negativePrompt: false, watermark: false, mask: false, series: false },
  execution: 'sync',
}

export type MiniMaxProviderConfig = {
  apiKey: string
  /** Default: https://api.minimax.io */
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

function mapSize(request: ImageGenRequest): Record<string, unknown> {
  // MiniMax accepts explicit width/height (512..2048, multiples of 8); when
  // the requested size does not fit that window, fall back to the nearest
  // aspect_ratio enum (never send both — aspect_ratio would win).
  const { width, height } = request.size
  if (
    width >= 512 && width <= 2048 && height >= 512 && height <= 2048 &&
    width % 8 === 0 && height % 8 === 0
  ) {
    return { width, height }
  }
  return { aspect_ratio: formatRatio(nearestRatio(request.size, MINIMAX_RATIOS)) }
}

type MiniMaxResponse = {
  data?: { image_base64?: string[] }
  base_resp?: { status_code?: number; status_msg?: string }
}

/**
 * MiniMax image-01 (POST /v1/image_generation). Character-reference images go
 * as subject_reference with base64; we always request response_format=base64
 * to skip the 24h-expiring URL path.
 */
export function createMiniMaxProvider(config: MiniMaxProviderConfig): ImageGenProvider {
  const base = (config.baseUrl ?? 'https://api.minimax.io').replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? 'image-01'

  return {
    id: 'minimax',
    capabilities: CAPABILITIES,
    async generate(request) {
      if (request.mask) throw new ImageGenError('INVALID_REQUEST', 'minimax does not support mask editing')
      const body: Record<string, unknown> = {
        model: request.model ?? defaultModel,
        // MiniMax caps prompts at 1500 chars.
        prompt: request.prompt.slice(0, 1500),
        n: Math.min(Math.max(request.n, 1), 9),
        response_format: 'base64',
        prompt_optimizer: request.options.enhancePrompt ?? false,
        ...mapSize(request),
      }
      if (request.seed !== undefined) body['seed'] = request.seed
      if (request.references.length > 0) {
        body['subject_reference'] = request.references
          .slice(0, CAPABILITIES.maxReferences)
          .map((r) => ({ type: 'character', image_file: `data:${r.mimeType};base64,${r.data.toString('base64')}` }))
      }
      const res = await fetchFn(`${base}/v1/image_generation`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(body),
      })
      const json = (await res.json()) as MiniMaxResponse
      if (!res.ok || !json.data) {
        throw new ImageGenError('PROVIDER_ERROR', `minimax ${res.status}: ${json.base_resp?.status_msg ?? res.statusText}`)
      }
      return {
        kind: 'completed',
        images: (json.data.image_base64 ?? []).map((b64) => ({
          data: Buffer.from(b64, 'base64'),
          mimeType: 'image/jpeg',
        })),
      }
    },
  }
}
