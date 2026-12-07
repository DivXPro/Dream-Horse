import { ImageGenError } from '../errors.js'
import type {
  ImageGenCapabilities,
  ImageGenProvider,
  ImageGenRequest,
} from '../types.js'
import { formatRatio, GOOGLE_RATIOS, nearestRatio } from '../size.js'

export const GOOGLE_IMAGE_MODELS = [
  { id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1' },
  { id: 'gemini-3.1-flash-image', label: 'Nano Banana 2' },
  { id: 'gemini-3-pro-image', label: 'Nano Banana Pro' },
  { id: 'gemini-3.1-flash-lite-image', label: 'Nano Banana 2 Lite' },
] as const

const LITE_MODEL = 'gemini-3.1-flash-lite-image'
const WIDE_RATIOS = [...GOOGLE_RATIOS, { w: 1, h: 4 }, { w: 4, h: 1 }, { w: 1, h: 8 }, { w: 8, h: 1 }]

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
  const defaultModel = config.defaultModel ?? GOOGLE_IMAGE_MODELS[0].id
  const capabilitiesFor = (model = defaultModel): ImageGenCapabilities =>
    model === LITE_MODEL ? { ...CAPABILITIES, maxReferences: 1 } : CAPABILITIES

  return {
    id: 'imagen',
    defaultModel,
    models: GOOGLE_IMAGE_MODELS,
    capabilities: capabilitiesFor(),
    capabilitiesFor,
    async generate(request) {
      if (request.mask) throw new ImageGenError('INVALID_REQUEST', 'google image models do not take a mask; describe the edit region in the prompt')
      const model = request.model ?? defaultModel
      const { maxReferences } = capabilitiesFor(model)
      if (request.references.length > maxReferences) {
        throw new ImageGenError('INVALID_REQUEST', `${model} accepts at most ${maxReferences} reference images`)
      }
      const ratios = model === 'gemini-3-pro-image' ? GOOGLE_RATIOS : WIDE_RATIOS
      const ratio = formatRatio(nearestRatio(request.size, ratios))
      const edge = Math.max(request.size.width, request.size.height)
      const imageSize = model === LITE_MODEL || edge < 2048 ? '1K' : edge < 3840 ? '2K' : '4K'
      const input: Record<string, unknown>[] = [{ type: 'text', text: request.prompt }]
      for (const ref of request.references) {
        input.push({ type: 'image', data: ref.data.toString('base64'), mime_type: ref.mimeType })
      }
      const res = await fetchFn(`${base}/v1beta/interactions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': config.apiKey,
          'api-revision': '2026-05-20',
        },
        body: JSON.stringify({
          model,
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
