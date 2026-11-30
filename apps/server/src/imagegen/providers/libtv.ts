import { randomUUID } from 'node:crypto'
import { record, text, type LibTVClient } from '../../libtv/client.js'
import { LIBTV_IMAGE_TYPES, libtvTaskIdentifier, recoverableWrite, uploadLibTVReference } from '../../libtv/media.js'
import { ImageGenError } from '../errors.js'
import { formatRatio, nearestRatio } from '../size.js'
import type { ImageGenCapabilities, ImageGenProvider, ImageGenRequest } from '../types.js'

export const LIBTV_IMAGE_MODELS = [
  { id: 'doubao-seedream-5-5', label: 'Seedream 5.5' },
  { id: 'doubao-seedream-5-0-pro', label: 'Seedream 5.0 Pro' },
  { id: 'seedream-5', label: 'Seedream 5.0 Lite' },
  { id: 'jimeng-4.6', label: 'Seedream 4.6' },
  { id: 'seedream-4.5', label: 'Seedream 4.5' },
  { id: 'seedream-4', label: 'Seedream 4.0' },
] as const

const capabilities: ImageGenCapabilities = {
  modes: ['text_to_image', 'image_to_image', 'edit'],
  sizeHandling: 'tiers',
  maxReferences: 10,
  maxOutputs: 4,
  outputCounts: [1, 2, 4],
  supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
  execution: 'async',
}

function creativeParams(contract: Record<string, unknown>, request: ImageGenRequest) {
  const controls = record(record(record(contract['parameterSchemas'])['generate'])['properties'])
  const counts = record(controls['count'])['enum']
  if (!Array.isArray(counts) || !counts.includes(request.n)) {
    throw new ImageGenError('INVALID_REQUEST', 'The LibTV model does not support the requested image count')
  }

  const params: Record<string, string | number> = { count: request.n }
  const ratioValues = record(controls['ratio'])['enum']
  const ratios = (Array.isArray(ratioValues) ? ratioValues : []).flatMap((value) => {
    if (typeof value !== 'string' || !/^[1-9]\d*:[1-9]\d*$/.test(value)) return []
    const [width, height] = value.split(':').map(Number)
    return [{ w: width!, h: height! }]
  })
  if (ratios.length) params['ratio'] = formatRatio(nearestRatio(request.size, ratios))

  const qualityValues = record(controls['quality'])['enum']
  const tiers = (Array.isArray(qualityValues) ? qualityValues : []).flatMap((value) =>
    typeof value === 'string' && /^\d+(?:\.\d+)?K$/.test(value)
      ? [{ value, pixels: Number.parseFloat(value) * 1024 }]
      : [],
  ).sort((left, right) => left.pixels - right.pixels)
  const longSide = Math.max(request.size.width, request.size.height)
  const tier = tiers.find(({ pixels }) => pixels >= longSide) ?? tiers.at(-1)
  if (tier) params['quality'] = tier.value
  return params
}

function imageOutputs(value: unknown): string[] {
  if (typeof value === 'string') return value.startsWith('https://') ? [value] : []
  if (Array.isArray(value)) return value.flatMap(imageOutputs)
  if (value === null || typeof value !== 'object') return []
  const item = record(value)
  for (const key of ['images', 'imageUrls', 'image_urls', 'imageUrl', 'image_url', 'image', 'originalUrl', 'url', 'outputs', 'output']) {
    const urls = imageOutputs(item[key])
    if (urls.length) return urls
  }
  return []
}

export function createLibTVImageProvider(client: LibTVClient, projectId: string): ImageGenProvider {
  const defaultModel = LIBTV_IMAGE_MODELS[0].id
  return {
    id: 'libtv',
    defaultModel,
    models: LIBTV_IMAGE_MODELS,
    capabilities,

    async generate(request) {
      const model = request.model ?? defaultModel
      if (!LIBTV_IMAGE_MODELS.some(({ id }) => id === model)) {
        throw new ImageGenError('INVALID_REQUEST', 'Select a supported LibTV image model')
      }
      if (!capabilities.outputCounts?.includes(request.n)) {
        throw new ImageGenError('INVALID_REQUEST', 'LibTV Seedream generates 1, 2 or 4 images per request')
      }
      if (request.mask) throw new ImageGenError('INVALID_REQUEST', 'LibTV Seedream does not support mask editing')
      const withReferences = request.references.length > 0
      if (!withReferences && request.mode !== 'text_to_image') {
        throw new ImageGenError('INVALID_REQUEST', 'LibTV Seedream requires a reference image for image-to-image and edits')
      }
      if (request.references.length > capabilities.maxReferences) {
        throw new ImageGenError('INVALID_REQUEST', `LibTV Seedream accepts at most ${capabilities.maxReferences} reference images`)
      }
      if (request.references.some(({ mimeType, data }) => !LIBTV_IMAGE_TYPES.includes(mimeType) || !data.length)) {
        throw new ImageGenError('INVALID_REQUEST', 'LibTV reference images must be non-empty JPEG, PNG or WebP files')
      }

      const key = request.idempotencyKey ?? randomUUID()
      const signal = AbortSignal.timeout(55_000)
      const session = await client.connect(signal)
      if (withReferences) {
        const health = await session.call('doctor')
        if (record(health['executionAdmission'])['canvasRun'] !== true) {
          throw new ImageGenError('PROVIDER_ERROR', 'LibTV canvas generation is disabled for this account or deployment')
        }
      }
      const project = await session.call('target_project', { projectId })
      if (project['canEdit'] !== true) throw new Error('LibTV requires edit access to the configured project')
      const selected = await session.call('get_model', { model })
      const contract = record(selected['inputContract'])
      if (contract['model'] !== model) throw new Error(`LibTV did not confirm the model ${model}`)
      const maxPrompt = record(contract['promptSchema'])['maxLength']
      if (typeof maxPrompt === 'number' && request.prompt.length > maxPrompt) {
        throw new ImageGenError('INVALID_REQUEST', `The selected LibTV model accepts prompts of at most ${maxPrompt} characters`)
      }
      const params = creativeParams(contract, request)

      if (!withReferences) {
        const task = await recoverableWrite(session, 'generation_submit', {
          project_id: projectId,
          idempotency_key: key,
          kind: 'image',
          request: { model, prompt: request.prompt, params },
        }, signal)
        return { kind: 'pending', providerTaskId: `${projectId}:${libtvTaskIdentifier(task)}` }
      }

      const nodes = await Promise.all(request.references.map((reference, index) =>
        uploadLibTVReference(client, session, projectId, {
          ...reference, kind: 'image', label: `参考图 ${index + 1}`,
        }, `dreamloom:${key}:${index}`, signal),
      ))
      const legend = nodes.map((id, index) => `参考图 ${index + 1}={{Node ${id}}}`).join('\n')
      const annotatedPrompt = `${request.prompt}\n\n${legend}`
      const task = await recoverableWrite(session, 'create_node', {
        name: `DreamLoom ${key}`,
        nodeType: 'image', projectId, model, params,
        idempotencyKey: key, left: nodes, run: true,
        prompt: typeof maxPrompt === 'number' && annotatedPrompt.length > maxPrompt ? request.prompt : annotatedPrompt,
      }, signal)
      return { kind: 'pending', providerTaskId: `${projectId}:${libtvTaskIdentifier(task)}` }
    },

    async checkTask(providerTaskId) {
      const separator = providerTaskId.indexOf(':')
      if (separator <= 0 || separator === providerTaskId.length - 1) throw new Error('LibTV image job has no recorded canvas or task')
      const originalProjectId = providerTaskId.slice(0, separator)
      const taskId = providerTaskId.slice(separator + 1)
      const signal = AbortSignal.timeout(28_000)
      const session = await client.connect(signal)
      const response = await session.call('task_status', { project_id: originalProjectId, task_id: taskId })
      const task = record(response['task'])
      const status = text(task['status']) ?? text(task['state']) ?? text(response['status']) ?? text(response['state'])
      const state = status?.toLowerCase()
      if (state && ['pending', 'queued', 'accepted', 'running', 'processing', 'submitted', 'in_progress'].includes(state)) {
        return { kind: 'pending', providerTaskId }
      }
      if (!state || !['completed', 'success', 'succeeded'].includes(state)) {
        throw new Error(`LibTV image generation did not complete (${status ?? 'missing status'})`)
      }
      const result = task['result'] ?? response['result']
      const nodeId = text(response['nodeId']) ?? text(task['nodeId']) ?? text(record(result)['nodeId'])
      let urls = imageOutputs(result)
      if (!urls.length) urls = imageOutputs(task['outputs'] ?? response['outputs'])
      if (!urls.length && nodeId) {
        const node = await session.call('read_node', { projectId: originalProjectId, node: nodeId })
        urls = imageOutputs(record(node['node'])['data'])
        if (!urls.length) urls = imageOutputs(node['media'])
      }
      if (!urls.length) throw new Error('LibTV completed the task without image output URLs')
      return { kind: 'completed', images: await Promise.all(urls.map((url) => client.downloadImage(url, signal))) }
    },
  }
}
