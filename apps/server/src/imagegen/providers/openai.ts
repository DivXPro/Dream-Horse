import { ImageGenError } from '../errors.js'
import type {
  ImageGenCapabilities,
  ImageGenProvider,
  ImageGenRequest,
} from '../types.js'
import { clamp, fitWithinRatio, nearestSize, OPENAI_1X_SIZES, roundToMultiple } from '../size.js'

const CAPABILITIES: ImageGenCapabilities = {
  modes: ['text_to_image', 'image_to_image', 'edit'],
  sizeHandling: 'arbitrary',
  maxReferences: 16,
  supports: { seed: false, negativePrompt: false, watermark: false, mask: true, series: false },
  execution: 'sync',
}

export type OpenAIImageProviderConfig = {
  apiKey: string
  /** Base URL, e.g. https://api.openai.com or an OpenAI-compatible proxy. */
  baseUrl?: string
  defaultModel?: string
  fetchFn?: typeof fetch
}

function mapSize(request: ImageGenRequest, isV2: boolean): string {
  if (!isV2) {
    const s = nearestSize(request.size, OPENAI_1X_SIZES)
    return `${s.width}x${s.height}`
  }
  // gpt-image-2: arbitrary WxH, multiples of 16, ratio 1:3..3:1, ≤3840.
  const fitted = fitWithinRatio(request.size, 1 / 3, 3)
  const width = clamp(roundToMultiple(fitted.width, 16), 16, 3840)
  const height = clamp(roundToMultiple(fitted.height, 16), 16, 3840)
  return `${width}x${height}`
}

/**
 * OpenAI images API (gpt-image-2.5 / gpt-image-2). Text-to-image goes through
 * /v1/images/generations (JSON); anything with references or a mask goes
 * through /v1/images/edits (multipart). Responses may be b64_json or URL;
 * both are accepted so OpenAI-compatible relays work.
 */
async function readImages(
  data: { b64_json?: string; url?: string }[] | undefined,
  fetchFn: typeof fetch,
): Promise<{ data: Buffer; mimeType: string }[]> {
  return Promise.all(
    (data ?? []).map(async (item) => {
      if (item.b64_json) {
        return { data: Buffer.from(item.b64_json, 'base64'), mimeType: 'image/png' }
      }
      if (!item.url) {
        throw new ImageGenError('PROVIDER_ERROR', 'openai returned no b64_json or url')
      }
      const res = await fetchFn(item.url)
      if (!res.ok) throw new ImageGenError('PROVIDER_ERROR', `openai result download failed (${res.status})`)
      return {
        data: Buffer.from(await res.arrayBuffer()),
        mimeType: res.headers.get('content-type') ?? 'image/png',
      }
    }),
  )
}

export function createOpenAIImageProvider(config: OpenAIImageProviderConfig): ImageGenProvider {
  const root = (config.baseUrl ?? 'https://api.openai.com').replace(/\/+$/, '')
  // Accept both `https://relay.example` and `https://relay.example/v1`.
  const base = /\/v1$/.test(root) ? root : `${root}/v1`
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? 'gpt-image-2.5-sunburst'

  return {
    id: 'openai',
    capabilities: CAPABILITIES,
    async generate(request) {
      if (request.negativePrompt || request.seed !== undefined) {
        throw new ImageGenError('INVALID_REQUEST', 'openai image models support neither negativePrompt nor seed')
      }
      const model = request.model ?? defaultModel
      const isV2 = /gpt-image-2/.test(model)

      if (request.mode === 'text_to_image' && request.references.length === 0 && !request.mask) {
        const res = await fetchFn(`${base}/images/generations`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify({
            model,
            prompt: request.prompt,
            n: clamp(request.n, 1, 10),
            size: mapSize(request, isV2),
            ...(request.quality ? { quality: request.quality } : {}),
          }),
        })
        const body = (await res.json()) as {
          data?: { b64_json?: string; url?: string }[]
          error?: { message?: string }
        }
        if (!res.ok) throw new ImageGenError('PROVIDER_ERROR', `openai ${res.status}: ${body.error?.message ?? res.statusText}`)
        return { kind: 'completed', images: await readImages(body.data, fetchFn) }
      }

      // Edits: multipart with image parts + optional alpha mask (transparent = edit area).
      const form = new FormData()
      form.append('model', model)
      form.append('prompt', request.prompt)
      form.append('n', String(clamp(request.n, 1, 10)))
      form.append('size', mapSize(request, isV2))
      for (const ref of request.references.slice(0, CAPABILITIES.maxReferences)) {
        form.append('image[]', new Blob([new Uint8Array(ref.data)], { type: ref.mimeType }), 'reference.png')
      }
      if (request.mask) {
        form.append('mask', new Blob([new Uint8Array(request.mask.data)], { type: request.mask.mimeType }), 'mask.png')
      }
      const res = await fetchFn(`${base}/images/edits`, {
        method: 'POST',
        headers: { authorization: `Bearer ${config.apiKey}` },
        body: form,
      })
      const body = (await res.json()) as {
        data?: { b64_json?: string; url?: string }[]
        error?: { message?: string }
      }
      if (!res.ok) throw new ImageGenError('PROVIDER_ERROR', `openai edits ${res.status}: ${body.error?.message ?? res.statusText}`)
      return { kind: 'completed', images: await readImages(body.data, fetchFn) }
    },
  }
}
