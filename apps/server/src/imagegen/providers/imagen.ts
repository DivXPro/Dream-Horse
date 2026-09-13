import { ImageGenError } from '../errors.js'
import type {
  ImageGenCapabilities,
  ImageGenProvider,
  ImageGenRequest,
} from '../types.js'
import { formatRatio, GOOGLE_RATIOS, nearestRatio } from '../size.js'

const CAPABILITIES: ImageGenCapabilities = {
  modes: ['text_to_image', 'image_to_image', 'edit'],
  sizeHandling: 'enum-ratios',
  maxReferences: 14,
  supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
  execution: 'sync',
}

export type GoogleImageProviderConfig = {
  apiKey: string
  /** Default: https://generativelanguage.googleapis.com */
  baseUrl?: string
  /** Default: gemini-3.1-flash-image (Nano Banana). */
  defaultModel?: string
  fetchFn?: typeof fetch
}

type InteractionResponse = {
  id?: string
  output_image?: { data?: string; mime_type?: string }
  steps?: {
    type?: string
    content?: { type?: string; data?: string; mime_type?: string }[]
  }[]
  error?: { message?: string }
}

/**
 * Google Nano Banana via the Gemini Interactions API
 * (POST /v1beta/interactions). Imagen 4 on the Gemini API was shut down on
 * 2026-08-17; this is its documented successor path. References/edits travel
 * in the same call as image input blocks. Response bytes come back base64 in
 * `output_image` (or, for interleaved output, per-step image blocks).
 */
export function createGoogleImageProvider(config: GoogleImageProviderConfig): ImageGenProvider {
  const base = (config.baseUrl ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '')
  const fetchFn = config.fetchFn ?? fetch
  const defaultModel = config.defaultModel ?? 'gemini-3.1-flash-image'

  return {
    id: 'imagen',
    capabilities: CAPABILITIES,
    async generate(request) {
      if (request.mask) throw new ImageGenError('INVALID_REQUEST', 'google image models do not take a mask; describe the edit region in the prompt')
      const ratio = formatRatio(nearestRatio(request.size, GOOGLE_RATIOS))
      const imageSize = Math.max(request.size.width, request.size.height) >= 2048 ? '2K' : '1K'
      const input: Record<string, unknown>[] = [{ type: 'text', text: request.prompt }]
      for (const ref of request.references.slice(0, CAPABILITIES.maxReferences)) {
        input.push({ type: 'image', data: ref.data.toString('base64'), mime_type: ref.mimeType })
      }
      const res = await fetchFn(`${base}/v1beta/interactions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': config.apiKey,
        },
        body: JSON.stringify({
          model: request.model ?? defaultModel,
          input,
          response_format: {
            type: 'image',
            mime_type: 'image/png',
            aspect_ratio: ratio,
            image_size: imageSize,
          },
        }),
      })
      const json = (await res.json()) as InteractionResponse
      if (!res.ok) throw new ImageGenError('PROVIDER_ERROR', `google ${res.status}: ${json.error?.message ?? res.statusText}`)

      const images: { data: Buffer; mimeType: string }[] = []
      if (json.output_image?.data) {
        images.push({
          data: Buffer.from(json.output_image.data, 'base64'),
          mimeType: json.output_image.mime_type ?? 'image/png',
        })
      } else {
        // Interleaved output: collect image blocks from model steps.
        for (const step of json.steps ?? []) {
          if (step.type !== 'model_output') continue
          for (const part of step.content ?? []) {
            if (part.type === 'image' && part.data) {
              images.push({ data: Buffer.from(part.data, 'base64'), mimeType: part.mime_type ?? 'image/png' })
            }
          }
        }
      }
      return { kind: 'completed', images }
    },
  }
}
