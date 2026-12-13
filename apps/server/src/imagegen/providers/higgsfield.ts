import type { HiggsfieldClient } from '../../higgsfield/client.js'
import { enabledModelCatalog, HIGGSFIELD_IMAGE_MODELS } from '../../higgsfield/models.js'
import { ImageGenError } from '../errors.js'
import { formatRatio, KLING_RATIOS, nearestRatio, type Ratio } from '../size.js'
import type { ImageGenCapabilities, ImageGenProvider, ImageGenRequest } from '../types.js'

type ModelId = typeof HIGGSFIELD_IMAGE_MODELS[number]['id']
type ImageModel = {
  endpoint: string
  edit?: string
  ratios: Ratio[]
  resolutions: string[]
  maxReferences: number
  singleReference?: boolean
  batch?: boolean
  series?: boolean
  seed?: [number, number]
  negativePrompt?: boolean
  enhance?: 'enhance_prompt' | 'prompt_extend'
  qualities?: string[]
}

function ratios(values: string): Ratio[] {
  return values.split(' ').map((value) => {
    const [w, h] = value.split(':')
    return { w: Number(w), h: Number(h) }
  })
}

const soul: ImageModel = {
  endpoint: 'higgsfield-ai/soul/standard',
  ratios: ratios('16:9 9:16 1:1 4:3 3:4 2:3 3:2'),
  resolutions: ['720p', '1080p'], maxReferences: 0, batch: true, seed: [1, 1_000_000], enhance: 'enhance_prompt',
}
const turbo: ImageModel = {
  endpoint: 'z-image/turbo', ratios: ratios('1:1 2:3 3:2 3:4 4:3 7:9 9:7 9:16 16:9 21:9'),
  resolutions: ['1k', '2k'], maxReferences: 0, seed: [0, 2_147_483_647], enhance: 'prompt_extend',
}
const recraft: ImageModel = {
  endpoint: 'recraft/v4.1/text-to-image',
  ratios: ratios('1:1 2:1 1:2 3:2 2:3 4:3 3:4 5:4 4:5 6:10 14:10 10:14 16:9 9:16'),
  resolutions: ['1k'], maxReferences: 0,
}
const marketing: ImageModel = {
  endpoint: 'marketing-studio/image', ratios: KLING_RATIOS, resolutions: ['1k', '2k', '4k'],
  maxReferences: 16, qualities: ['low', 'medium', 'high'],
}
const studioQualities = ['low', 'medium', 'high', 'xhigh', 'max']

const imageModels: Record<ModelId, ImageModel> = {
  'seedream-5.0-pro': {
    endpoint: 'bytedance/seedream/v5.0/pro/text-to-image', edit: 'bytedance/seedream/v5.0/pro/edit',
    ratios: KLING_RATIOS, resolutions: ['1k', '1.5k', '2k'], maxReferences: 10,
  },
  'kling-image-4.0': {
    endpoint: 'kling-image/v4.0/text-to-image', edit: 'kling-image/v4.0/edit',
    ratios: KLING_RATIOS, resolutions: ['2k', '4k', '8k'], maxReferences: 10, series: true,
  },
  'grok-imagine-image-2.0': {
    endpoint: 'xai/grok-imagine-image-2.0', ratios: ratios('1:1 1:2 2:1 3:2 2:3 4:3 3:4 16:9 9:16'),
    resolutions: ['1k', '2k'], maxReferences: 10, qualities: ['low', 'medium'],
  },
  'soul-2': {
    ...soul, endpoint: 'higgsfield-ai/soul/v2/standard', edit: 'higgsfield-ai/soul/v2/image-to-image',
    maxReferences: 1, singleReference: true,
  },
  'soul-standard': soul,
  'qwen-image-3': {
    ...turbo, endpoint: 'alibaba/qwen-image-3/text-to-image', edit: 'alibaba/qwen-image-3/edit',
    maxReferences: 3, negativePrompt: true,
  },
  'ideogram-4.0': {
    endpoint: 'ideogram/v4.0', maxReferences: 1, singleReference: true, resolutions: [],
    ratios: ratios('1:1 1:2 2:1 2:3 3:2 4:5 5:4 9:16 16:9 5:8 8:5 3:4 4:3 9:22 22:9 9:23 23:9 3:8 8:3 5:12 12:5 1:3 3:1'),
  },
  'z-image-turbo': turbo,
  'recraft-4.1': recraft,
  'recraft-4.1-pro': { ...recraft, endpoint: 'recraft/v4.1/pro/text-to-image', resolutions: ['2k'] },
  'recraft-4.1-utility': { ...recraft, endpoint: 'recraft/v4.1/utility/text-to-image' },
  'recraft-4.1-utility-pro': { ...recraft, endpoint: 'recraft/v4.1/utility/pro/text-to-image', resolutions: ['2k'] },
  'marketing-studio-image': marketing,
  'marketing-studio-image-flare': { ...marketing, endpoint: 'marketing-studio/image/flare', qualities: studioQualities },
  'marketing-studio-image-sunburst': { ...marketing, endpoint: 'marketing-studio/image/sunburst', qualities: studioQualities },
  'ai-influencer': {
    endpoint: 'higgsfield/ai-influencer', ratios: [], resolutions: [], maxReferences: 4, seed: [1, 1_000_000],
  },
}

function capabilities(model: ImageModel): ImageGenCapabilities & { maxOutputs: number } {
  return {
    modes: model.maxReferences ? ['text_to_image', 'image_to_image', 'edit'] : ['text_to_image'],
    sizeHandling: model.resolutions.length ? 'tiers' : 'enum-ratios',
    maxReferences: model.maxReferences,
    maxOutputs: model.series ? 10 : model.batch ? 4 : 1,
    ...(model.batch ? { outputCounts: [1, 4] } : {}),
    supports: {
      seed: !!model.seed, negativePrompt: !!model.negativePrompt, watermark: false, mask: false, series: !!model.series,
    },
    execution: 'async',
  }
}

function imagePayload(model: ImageModel, request: ImageGenRequest, urls: string[]) {
  const { prompt, size, seed, quality, negativePrompt, options, n } = request
  const payload: Record<string, unknown> = {}
  if (model.seed && seed !== undefined) payload.seed = seed
  if (model.endpoint === 'higgsfield/ai-influencer') {
    return {
      ...payload, brief: prompt,
      ...(urls.length ? { image_url: urls[0] } : {}),
      ...(urls.length > 1 ? { item_image_urls: urls.slice(1) } : {}),
    }
  }
  payload.prompt = prompt
  payload.aspect_ratio = formatRatio(nearestRatio(size, model.ratios))
  const longSide = Math.max(size.width, size.height)
  if (model.resolutions.length) {
    payload.resolution = model.resolutions.find((value) => {
      const pixels = value.endsWith('p') ? parseInt(value) * 16 / 9 : parseFloat(value) * 1024
      return pixels >= longSide
    }) ?? model.resolutions.at(-1)
  }
  if (urls.length) {
    if (model.singleReference) payload.image_url = urls[0]
    else payload.image_urls = urls
  }
  if (model.batch) payload.batch_size = n
  if (model.series && n > 1) payload.series_amount = n
  if (model.negativePrompt && negativePrompt) payload.negative_prompt = negativePrompt
  if (model.enhance && options.enhancePrompt !== undefined) payload[model.enhance] = options.enhancePrompt
  if (quality && model.qualities?.includes(quality)) payload.quality = quality
  return payload
}

export function createHiggsfieldImageProvider(
  client: HiggsfieldClient,
  disabledModels: readonly string[],
  preferredModel?: string,
): ImageGenProvider | undefined {
  const { models, defaultModel } = enabledModelCatalog(HIGGSFIELD_IMAGE_MODELS, disabledModels, preferredModel)
  if (!defaultModel) return undefined
  return {
    id: 'higgsfield',
    defaultModel,
    models,
    capabilities: capabilities(imageModels[defaultModel]),
    capabilitiesFor: (id) => capabilities(imageModels[models.find((entry) => entry.id === id)?.id ?? defaultModel]),
    async generate(request) {
      const model = models.find(({ id }) => id === (request.model ?? defaultModel))
      if (!model) throw new ImageGenError('INVALID_REQUEST', 'Select an enabled Higgsfield image model')
      const spec = imageModels[model.id]
      const caps = capabilities(spec)
      if (!Number.isInteger(request.n) || request.n < 1 || request.n > caps.maxOutputs || (caps.outputCounts && !caps.outputCounts.includes(request.n))) {
        throw new ImageGenError('INVALID_REQUEST', `${model.label} does not support this output count`)
      }
      if (request.references.length > spec.maxReferences || (!request.references.length && request.mode !== 'text_to_image')) {
        throw new ImageGenError('INVALID_REQUEST', `Invalid reference image count for ${model.label}`)
      }
      if (spec.seed && request.seed !== undefined &&
        (!Number.isInteger(request.seed) || request.seed < spec.seed[0] || request.seed > spec.seed[1])) {
        throw new ImageGenError('INVALID_REQUEST', `${model.label} requires a seed between ${spec.seed.join(' and ')}`)
      }
      const urls = await Promise.all(request.references.map((media) => client.publish(media)))
      const endpoint = urls.length && spec.edit ? spec.edit : spec.endpoint
      const providerTaskId = await client.submit(
        spec.series && request.n > 1 ? `${endpoint}/series` : endpoint,
        imagePayload(spec, request, urls),
        request.idempotencyKey,
      )
      return { kind: 'pending', providerTaskId }
    },
    async checkTask(providerTaskId) {
      const task = await client.checkTask(providerTaskId)
      if (!task) return { kind: 'pending', providerTaskId }
      if (!task.images?.length) throw new Error('Higgsfield did not return an image')
      const images = await Promise.all(task.images.map((image) => client.download(image.url, 'image', 'image/jpeg')))
      return { kind: 'completed', images }
    },
  }
}
