import { randomUUID } from 'node:crypto'
import { LibTVClient, record, text } from '../../libtv/client.js'
import {
  LIBTV_IMAGE_TYPES as imageTypes, LIBTV_VIDEO_TYPES as videoTypes, libtvTaskIdentifier,
  recoverableWrite, uploadLibTVReference, type LibTVReference,
} from '../../libtv/media.js'
import { VideoGenError } from '../errors.js'
import { LIBTV_VIDEO_MODELS } from '../models.js'
import type { VideoGenCapabilities, VideoGenProvider, VideoGenRequest } from '../types.js'

const capabilities: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
  durationRange: [4, 30],
  resolutions: ['480p', '720p', '1080p', '4k'],
  maxFrames: 0,
  frameInput: 'bytes',
  preferInlineImages: true,
  referenceVideoInput: 'bytes',
  maxReferenceImages: 1,
  maxReferenceVideos: 1,
  referenceImageConstraint: { mimeTypes: imageTypes },
  referenceVideoConstraint: { mimeTypes: videoTypes },
  supports: {
    seed: false, negativePrompt: false, watermark: false, audio: false,
    cameraFixed: false, lastFrame: false, keyframes: false,
  },
  execution: 'async',
}

const byModel: Record<string, VideoGenCapabilities> = {
  'star-video2.5': {
    ...capabilities, maxFrames: 1, supports: { ...capabilities.supports, audio: true },
  },
  'kling-v4': {
    ...capabilities, durationRange: [3, 30], aspectRatios: ['21:9', '16:9', '9:16', '1:1'],
    resolutions: ['720p', '1080p', '4k'],
  },
  'magi-2': { ...capabilities, resolutions: ['1080p'] },
}

type Intent = 'generate' | 'reference'

function references(request: VideoGenRequest, caps: VideoGenCapabilities) {
  const firstFrame: LibTVReference | undefined = request.firstFrame
    ? { ...request.firstFrame, kind: 'image', label: '首帧' }
    : undefined
  const images: LibTVReference[] = (request.referenceImages ?? []).map((image, index) => ({
    ...image, kind: 'image', label: request.referenceImageLabels?.[index] ?? `参考图 ${index + 1}`,
  }))
  const videos: LibTVReference[] = (request.referenceVideos ?? []).map((video, index) => {
    if (video.role !== 'feature' || !video.data || !video.mimeType) {
      throw new VideoGenError('INVALID_REQUEST', 'LibTV needs the original bytes of each reference video')
    }
    return { data: video.data, mimeType: video.mimeType, kind: 'video', label: video.label ?? `参考视频 ${index + 1}` }
  })
  if (
    request.lastFrame || request.keyframes?.length || request.referenceAudios?.length ||
    (request.videoOperation && request.videoOperation !== 'generate') ||
    (firstFrame && (!caps.maxFrames || images.length || videos.length)) ||
    images.length > (caps.maxReferenceImages ?? 0) || videos.length > (caps.maxReferenceVideos ?? 0)
  ) {
    throw new VideoGenError('INVALID_REQUEST', 'The selected LibTV model does not support this combination of references')
  }
  if ((request.referenceImageUrls?.length ?? 0) > 0 && !images.length) {
    throw new VideoGenError('INVALID_REQUEST', 'LibTV needs the original bytes of each reference image')
  }
  return { firstFrame, media: [...images, ...videos] }
}

function creativeParams(
  contract: Record<string, unknown>,
  request: VideoGenRequest,
  intent: Intent,
  fixedFirstFrame: boolean,
) {
  const schemas = record(contract['parameterSchemas'])
  const frame = record(record(contract['frameInputSchemas'])['generate'])
  const schema = fixedFirstFrame
    ? record(record(frame['properties'])['params'])
    : record(schemas[intent])
  const variant = Array.isArray(schema['anyOf']) ? record(schema['anyOf'][0]) : schema
  const controls = record(variant['properties'])
  if (!Object.keys(controls).length) {
    throw new VideoGenError('INVALID_REQUEST', `The LibTV model no longer exposes ${fixedFirstFrame ? 'first-frame' : intent} generation`)
  }
  const params: Record<string, string | number> = {}
  const ratio = 'ratio' in controls ? 'ratio' : 'ratio_auto'
  const ratioEnum = record(controls[ratio])['enum']
  if (ratio in controls && (!Array.isArray(ratioEnum) || ratioEnum.includes(request.aspectRatio))) {
    params[ratio] = request.aspectRatio
  } else if (ratio in controls && request.aspectRatioExplicit && request.aspectRatio !== 'adaptive') {
    throw new VideoGenError('INVALID_REQUEST', 'LibTV no longer supports the selected aspect ratio')
  }
  if ('duration' in controls) params['duration'] = request.durationSec
  if ('resolution' in controls) params['resolution'] = request.resolution
  if ('count' in controls) params['count'] = 1
  if ('enableSound' in controls && request.options.audio !== undefined) {
    params['enableSound'] = request.options.audio ? 'on' : 'off'
  }
  return params
}

function mediaOutput(value: unknown): string | undefined {
  if (typeof value === 'string' && value.startsWith('https://')) return value
  if (Array.isArray(value)) {
    for (const item of value) {
      const url = mediaOutput(item)
      if (url) return url
    }
    return undefined
  }
  const item = record(value)
  return text(item['videoUrl']) ?? text(item['video_url']) ?? mediaOutput(item['videos']) ??
    mediaOutput(item['video']) ?? mediaOutput(item['originalUrl']) ?? mediaOutput(item['url']) ??
    mediaOutput(item['outputs'])
}

export function createLibTVVideoProvider(client: LibTVClient, projectId: string): VideoGenProvider {
  const defaultModel = LIBTV_VIDEO_MODELS[0].id
  return {
    id: 'libtv',
    models: LIBTV_VIDEO_MODELS,
    defaultModel,
    capabilities: byModel[defaultModel]!,
    capabilitiesFor: (model = defaultModel) => byModel[Object.hasOwn(byModel, model) ? model : defaultModel]!,

    async generate(request) {
      const model = request.model ?? defaultModel
      const caps = byModel[model]
      if (!Object.hasOwn(byModel, model) || !caps) throw new VideoGenError('INVALID_REQUEST', 'Select a supported LibTV video model')
      const requestReferences = references(request, caps)
      const hasReferences = !!requestReferences.firstFrame || requestReferences.media.length > 0
      const intent: Intent = requestReferences.media.length ? 'reference' : 'generate'
      const key = request.idempotencyKey ?? randomUUID()
      const signal = AbortSignal.timeout(55_000)
      const session = await client.connect(signal)
      const health = await session.call('doctor')
      if (hasReferences && record(health['executionAdmission'])['canvasRun'] !== true) {
        throw new VideoGenError('PROVIDER_ERROR', 'LibTV canvas generation is disabled for this account or deployment')
      }
      const project = await session.call('target_project', { projectId })
      if (project['canEdit'] !== true) throw new Error('LibTV requires edit access to the configured project')
      const selected = await session.call('get_model', { model })
      const contract = record(selected['inputContract'])
      if (contract['model'] !== model) throw new Error(`LibTV did not confirm the model ${model}`)
      const params = creativeParams(contract, request, intent, !!requestReferences.firstFrame)

      if (!hasReferences) {
        const task = await recoverableWrite(session, 'generation_submit', {
          project_id: projectId,
          idempotency_key: key,
          kind: 'video',
          request: { model, prompt: request.prompt, params },
        }, signal)
        return { kind: 'pending', providerTaskId: `${projectId}:${libtvTaskIdentifier(task)}` }
      }

      const files = requestReferences.firstFrame ? [requestReferences.firstFrame] : requestReferences.media
      for (const file of files) {
        if (!(file.kind === 'image' ? imageTypes : videoTypes).includes(file.mimeType) || !file.data.length) {
          throw new VideoGenError('INVALID_REQUEST', `Invalid LibTV ${file.kind} reference`)
        }
      }
      const nodes = await Promise.all(files.map((file, index) =>
        uploadLibTVReference(client, session, projectId, file, `dreamloom:${key}:${index}`, signal)))
      const legend = requestReferences.firstFrame
        ? ''
        : files.map((file, index) => `${file.label}={{Node ${nodes[index]}}}`).join('\n')
      const task = await recoverableWrite(session, 'create_node', {
        name: `DreamLoom ${key}`,
        nodeType: 'video', projectId, model, intent, params,
        idempotencyKey: key, run: true,
        prompt: legend ? `${request.prompt}\n\n${legend}` : request.prompt,
        ...(requestReferences.firstFrame ? { startFrameNode: nodes[0] } : { left: nodes }),
      }, signal)
      return { kind: 'pending', providerTaskId: `${projectId}:${libtvTaskIdentifier(task)}` }
    },

    async checkTask(providerTaskId) {
      const separator = providerTaskId.indexOf(':')
      if (separator <= 0) throw new Error('LibTV job has no recorded canvas')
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
        throw new Error(`LibTV video generation did not complete (${status ?? 'missing status'})`)
      }
      const result = task['result'] ?? response['result']
      let url = mediaOutput(result) ?? mediaOutput(task['outputs']) ?? mediaOutput(response['outputs'])
      const nodeId = text(response['nodeId']) ?? text(task['nodeId']) ?? text(record(result)['nodeId'])
      if (!url && nodeId) {
        const node = await session.call('read_node', { projectId: originalProjectId, node: nodeId })
        url = mediaOutput(record(record(node['node'])['data'])) ?? mediaOutput(node['media'])
      }
      if (!url) throw new Error('LibTV completed the task without a video output URL')
      return { kind: 'completed', videos: [await client.downloadVideo(url, signal)] }
    },
  }
}
