import { ImageGenError } from '../errors.js'
import type {
  ImageGenCapabilities,
  ImageGenProvider,
  ImageGenRequest,
} from '../types.js'
import { clampDimensions, fitWithinRatio } from '../size.js'

const CAPABILITIES: ImageGenCapabilities = {
  modes: ['text_to_image', 'image_to_image'],
  sizeHandling: 'tiers',
  maxReferences: 14,
  supports: { seed: false, negativePrompt: false, watermark: true, mask: false, series: false },
  execution: 'sync',
}

export type SeedreamProviderConfig = {
  apiKey: string
  /** Default: https://ark.cn-beijing.volces.com */
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

function mapSize(request: ImageGenRequest): string {
  // Seedream 4.0: [1280x720, 4096x4096], ratio within [1/16, 16].
  const fitted = fitWithinRatio(request.size, 1 / 16, 16)
  const { width, height } = clampDimensions(fitted, 720, 4096)
  return `${width}x${height}`
}

/**
 * 字节 Seedream (火山方舟), OpenAI-compatible endpoint. References go as
 * base64 data URIs; we always request b64_json to skip the 24h-expiring URL
 * path entirely. Seedream 4.0 outputs jpeg.
 */
export function createSeedreamProvider(config: SeedreamProviderConfig): ImageGenProvider {
  const base = (config.baseUrl ?? 'https://ark.cn-beijing.volces.com').replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? 'doubao-seedream-4-0-250828'

  return {
    id: 'seedream',
    capabilities: CAPABILITIES,
    async generate(request) {
      // Seedream has no negativePrompt param — the provider's own guidance is
      // to embed exclusions in the prompt; we drop it rather than surprise users.
      if (request.mask) throw new ImageGenError('INVALID_REQUEST', 'seedream does not support mask editing')
      const body: Record<string, unknown> = {
        model: request.model ?? defaultModel,
        prompt: request.prompt,
        size: mapSize(request),
        response_format: 'b64_json',
        watermark: request.options.watermark ?? false,
      }
      if (request.references.length > 0) {
        body['image'] = request.references
          .slice(0, CAPABILITIES.maxReferences)
          .map((r) => `data:${r.mimeType};base64,${r.data.toString('base64')}`)
      }
      const res = await fetchFn(`${base}/api/v3/images/generations`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(body),
      })
      const json = (await res.json()) as {
        data?: { b64_json?: string }[]
        error?: { message?: string }
      }
      if (!res.ok) throw new ImageGenError('PROVIDER_ERROR', `seedream ${res.status}: ${json.error?.message ?? res.statusText}`)
      return {
        kind: 'completed',
        images: (json.data ?? []).map((d) => ({
          data: Buffer.from(d.b64_json ?? '', 'base64'),
          mimeType: 'image/jpeg',
        })),
      }
    },
  }
}
