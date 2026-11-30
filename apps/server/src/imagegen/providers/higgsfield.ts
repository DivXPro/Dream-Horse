import type { HiggsfieldClient } from '../../higgsfield/client.js'
import { enabledModelCatalog, HIGGSFIELD_IMAGE_MODELS } from '../../higgsfield/models.js'
import { ImageGenError } from '../errors.js'
import { KLING_RATIOS, nearestRatio } from '../size.js'
import type { ImageGenCapabilities, ImageGenProvider } from '../types.js'

const capabilities: ImageGenCapabilities = {
  modes: ['text_to_image', 'image_to_image', 'edit'],
  sizeHandling: 'tiers',
  maxReferences: 10,
  maxOutputs: 1,
  supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
  execution: 'async',
}

const imageEndpoints = { 'seedream-5.0-pro': 'bytedance/seedream/v5.0/pro' }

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
    capabilities,
    async generate(request) {
      const model = models.find(({ id }) => id === (request.model ?? defaultModel))
      if (!model) throw new ImageGenError('INVALID_REQUEST', 'Select an enabled Higgsfield image model')
      if (request.n > 1) throw new ImageGenError('INVALID_REQUEST', 'Seedream 5.0 Pro generates one image per request')
      const withReferences = request.references.length > 0
      if (!withReferences && request.mode !== 'text_to_image') {
        throw new ImageGenError('INVALID_REQUEST', 'Seedream 5.0 Pro requires a reference image for edits')
      }
      const ratio = nearestRatio(request.size, KLING_RATIOS)
      const longSide = Math.max(request.size.width, request.size.height)
      const imageUrls = await Promise.all(request.references.map((media) => client.publish(media)))
      const endpoint = `${imageEndpoints[model.id]}/${withReferences ? 'edit' : 'text-to-image'}`
      const providerTaskId = await client.submit(endpoint, {
        prompt: request.prompt,
        resolution: longSide <= 1024 ? '1k' : longSide <= 1536 ? '1.5k' : '2k',
        aspect_ratio: `${ratio.w}:${ratio.h}`,
        ...(withReferences ? { image_urls: imageUrls } : {}),
      }, request.idempotencyKey)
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
