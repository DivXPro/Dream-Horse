import {
  HIGGSFIELD_AUDIO_TYPES,
  HIGGSFIELD_IMAGE_TYPES,
  HIGGSFIELD_VIDEO_TYPES,
  type HiggsfieldClient,
} from '../../higgsfield/client.js'
import {
  enabledModelCatalog,
  HIGGSFIELD_SEEDANCE_DRAFT_MODEL,
  HIGGSFIELD_VIDEO_MODELS,
} from '../../higgsfield/models.js'
import { VideoGenError } from '../errors.js'
import { clampDuration, mapResolution, MINIMAX_VIDEO_RESOLUTIONS, nearestAspectRatio } from '../map.js'
import { compileSeedancePrompt } from '../prompt/seedanceCompiler.js'
import type { VideoGenCapabilities, VideoGenProvider, VideoGenRequest } from '../types.js'
import { additionalVideoModels, requiredUrl } from './higgsfield-catalog.js'

const seedanceCapabilities: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  resolutions: ['480p', '720p', '1080p', '4k'],
  aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
  durationRange: [4, 30],
  frameInput: 'url',
  maxFrames: 2,
  maxKeyframes: 2,
  maxReferenceImages: 30,
  maxReferenceVideos: 10,
  maxReferenceAudios: 10,
  maxTotalImages: 30,
  maxTotalReferences: 50,
  referenceImageConstraint: { mimeTypes: HIGGSFIELD_IMAGE_TYPES },
  referenceVideoConstraint: { mimeTypes: HIGGSFIELD_VIDEO_TYPES, maxTotalDurationSec: 30 },
  referenceAudioConstraint: { mimeTypes: HIGGSFIELD_AUDIO_TYPES, maxTotalDurationSec: 30 },
  supports: {
    seed: false,
    negativePrompt: false,
    watermark: false,
    audio: true,
    cameraFixed: false,
    lastFrame: true,
    keyframes: true,
    videoEdit: true,
    videoExtend: true,
  },
  execution: 'async',
}

const seedanceDraftCapabilities: VideoGenCapabilities = {
  ...seedanceCapabilities,
  resolutions: ['480p'],
}

const klingCapabilities: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  resolutions: ['720p', '1080p', '4k'],
  aspectRatios: ['16:9', '9:16', '1:1', '21:9'],
  durationRange: [3, 30],
  maxFrames: 2,
  maxKeyframes: 10,
  frameInput: 'url',
  maxReferenceImages: 10,
  maxReferenceVideos: 5,
  maxTotalImages: 10,
  maxTotalReferences: 15,
  referenceImageConstraint: { mimeTypes: HIGGSFIELD_IMAGE_TYPES },
  referenceVideoConstraint: { mimeTypes: HIGGSFIELD_VIDEO_TYPES },
  supports: { ...seedanceCapabilities.supports, audio: false, videoExtend: false },
  execution: 'async',
}

const minimaxCapabilities: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  resolutions: ['480p', '768p'],
  aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
  durationRange: [4, 15],
  maxFrames: 2,
  frameInput: 'url',
  maxReferenceImages: 9,
  maxReferenceVideos: 3,
  maxReferenceAudios: 3,
  maxTotalImages: 9,
  maxTotalReferences: 15,
  referenceImageConstraint: { mimeTypes: HIGGSFIELD_IMAGE_TYPES },
  referenceVideoConstraint: { mimeTypes: HIGGSFIELD_VIDEO_TYPES },
  referenceAudioConstraint: { mimeTypes: HIGGSFIELD_AUDIO_TYPES },
  supports: { ...klingCapabilities.supports, videoEdit: false, keyframes: false },
  execution: 'async',
}

function seedanceRequest(request: VideoGenRequest, draft: boolean) {
  const [first, last] = request.keyframeUrls?.length
    ? request.keyframeUrls
    : [request.frameUrls?.first, request.frameUrls?.last]
  const images = request.referenceImageUrls ?? []
  const operation = request.videoOperation ?? 'generate'
  const inputVideos = request.referenceVideos ?? []
  const source = operation === 'generate' ? undefined : inputVideos.find((video) => video.role === 'edit') ?? inputVideos[0]
  const references = inputVideos.filter((video) => video !== source)
  const videos = references.map(requiredUrl)
  const audios = (request.referenceAudios ?? []).map(requiredUrl)
  if (operation !== 'generate' && !source) {
    throw new VideoGenError('INVALID_REQUEST', 'Seedance video editing and extension require a source video')
  }
  const withReferences = images.length + videos.length + audios.length > 0
  if (audios.length && !source && !images.length && !videos.length) {
    throw new VideoGenError('INVALID_REQUEST', 'Seedance audio references require an image or video')
  }
  const aspectRatio = nearestAspectRatio(request.aspectRatio, seedanceCapabilities.aspectRatios)
  const prompt = request.compiled?.prompt ?? (withReferences ? compileSeedancePrompt({
    prompt: request.prompt,
    imageLabels: images.map((_, index) => request.referenceImageLabels?.[index] ?? `参考图 ${index + 1}`),
    imageUsages: request.referenceImageUsages,
    videoLabels: references.map((item, index) => item.label ?? `参考视频 ${index + 1}`),
    audioLabels: (request.referenceAudios ?? []).map((item, index) => item.label ?? `参考音频 ${index + 1}`),
  }).prompt : request.prompt)
  const payload = {
    prompt,
    ...(operation === 'edit' ? {} : { duration: Math.round(request.durationSec) }),
    resolution: draft ? '480p' : request.resolution,
    ...(draft ? { draft: true } : {}),
    ...(request.options.audio !== undefined ? { generate_audio: request.options.audio } : {}),
  }
  if (last && !first) throw new VideoGenError('INVALID_REQUEST', 'Seedance requires a first frame with the last frame')
  if (first) {
    return {
      workflow: 'image-to-video',
      payload: { ...payload, image_url: first, ...(last ? { end_image_url: last } : {}) },
    }
  }
  return {
    workflow: source ? `video-${operation}` : withReferences ? 'reference-to-video' : 'text-to-video',
    payload: {
      ...payload,
      ...(source ? { video_url: requiredUrl(source) } : { aspect_ratio: aspectRatio }),
      ...(images.length ? { image_urls: images } : {}),
      ...(videos.length ? { video_urls: videos } : {}),
      ...(audios.length ? { audio_urls: audios } : {}),
    },
  }
}

function klingRequest(request: VideoGenRequest) {
  const payload = {
    prompt: request.prompt,
    duration: Math.round(request.durationSec),
    resolution: request.resolution,
  }
  const aspectRatio = nearestAspectRatio(request.aspectRatio, klingCapabilities.aspectRatios)
  const images = request.referenceImageUrls ?? []
  const videos = request.referenceVideos ?? []
  const editing = request.videoOperation === 'edit'
  const source = editing ? (videos.find((video) => video.role === 'edit') ?? videos[0]) : undefined
  if (editing && !source) {
    throw new VideoGenError('INVALID_REQUEST', 'Kling 4.0 video editing requires a source video')
  }

  if (images.length || videos.length) {
    const references = videos.filter((video) => video !== source).map(requiredUrl)
    return {
      workflow: source ? 'video-edit' : 'reference-to-video',
      payload: {
        ...payload,
        aspect_ratio: request.aspectRatio === 'adaptive' ? 'adaptive' : aspectRatio,
        ...(source ? { video_url: requiredUrl(source) } : {}),
        ...(images.length ? { image_urls: images } : {}),
        ...(references.length ? { video_urls: references } : {}),
      },
    }
  }

  if (request.frameUrls?.last && !request.frameUrls.first) {
    throw new VideoGenError('INVALID_REQUEST', 'Kling requires a first frame with the last frame')
  }
  const keyframes = request.keyframeUrls ?? []
  const first = keyframes[0] ?? request.frameUrls?.first
  if (first) {
    const middle = keyframes.slice(1, -1)
    const last = keyframes.length > 1 ? keyframes.at(-1) : request.frameUrls?.last
    return {
      workflow: 'image-to-video',
      payload: {
        ...payload,
        image_url: first,
        ...(middle.length ? { image_urls: middle } : {}),
        ...(last ? { end_image_url: last } : {}),
      },
    }
  }

  return { workflow: 'text-to-video', payload: { ...payload, aspect_ratio: aspectRatio } }
}

function minimaxRequest(request: VideoGenRequest, adaptiveReferences: boolean) {
  const first = request.frameUrls?.first
  const last = request.frameUrls?.last
  const images = request.referenceImageUrls ?? []
  const videos = (request.referenceVideos ?? []).map(requiredUrl)
  const audios = (request.referenceAudios ?? []).map(requiredUrl)
  const hasReferences = images.length + videos.length + audios.length > 0
  const aspectRatio = nearestAspectRatio(request.aspectRatio, minimaxCapabilities.aspectRatios)
  const payload = {
    prompt: request.prompt,
    duration: clampDuration(request.durationSec, minimaxCapabilities.durationRange),
    resolution: mapResolution(request.resolution, MINIMAX_VIDEO_RESOLUTIONS),
  }
  if (first || last) {
    return {
      workflow: 'image-to-video',
      payload: {
        ...payload,
        aspect_ratio: 'adaptive',
        ...(first ? { image_url: first } : {}),
        ...(last ? { end_image_url: last } : {}),
      },
    }
  }
  return {
    workflow: hasReferences ? 'reference-to-video' : 'text-to-video',
    payload: {
      ...payload,
      aspect_ratio: hasReferences && adaptiveReferences && request.aspectRatio === 'adaptive'
        ? 'adaptive'
        : aspectRatio,
      ...(images.length ? { image_urls: images } : {}),
      ...(videos.length ? { video_urls: videos } : {}),
      ...(audios.length ? { audio_urls: audios } : {}),
    },
  }
}

function workflowModel(
  path: string,
  capabilities: VideoGenCapabilities,
  build: (request: VideoGenRequest) => { workflow: string; payload: Record<string, unknown> },
) {
  return {
    capabilities,
    request(request: VideoGenRequest) {
      const { workflow, payload } = build(request)
      return { endpoint: `${path}/${workflow}`, payload }
    },
  }
}

const videoModels = {
  ...additionalVideoModels,
  'seedance-2.5': workflowModel('bytedance/seedance-2.5', seedanceCapabilities, (request) => seedanceRequest(request, false)),
  [HIGGSFIELD_SEEDANCE_DRAFT_MODEL]: workflowModel(
    'bytedance/seedance-2.5', seedanceDraftCapabilities, (request) => seedanceRequest(request, true),
  ),
  'seedance-2.0': workflowModel('bytedance/seedance-2.0', {
    ...seedanceCapabilities,
    supports: { ...seedanceCapabilities.supports, videoEdit: false, videoExtend: false },
    durationRange: [4, 15],
    maxReferenceImages: 9, maxReferenceVideos: 3, maxReferenceAudios: 3, maxTotalImages: 9, maxTotalReferences: 12,
    referenceVideoConstraint: { mimeTypes: HIGGSFIELD_VIDEO_TYPES, maxTotalDurationSec: 15 },
    referenceAudioConstraint: { mimeTypes: HIGGSFIELD_AUDIO_TYPES, maxTotalDurationSec: 15 },
  }, (request) => seedanceRequest(request, false)),
  'kling-4.0': workflowModel('kling-video/v4.0', klingCapabilities, klingRequest),
  'kling-4.0-flash': workflowModel('kling-video/v4.0-flash', {
    ...klingCapabilities,
    resolutions: ['720p'], durationRange: [3, 20], maxFrames: 1, maxKeyframes: 0,
    referenceVideoConstraint: { mimeTypes: HIGGSFIELD_VIDEO_TYPES, maxTotalDurationSec: 20 },
    supports: { ...klingCapabilities.supports, lastFrame: false, keyframes: false },
  }, klingRequest),
  'minimax-h3-highspeed': workflowModel(
    'minimax/h3-highspeed', minimaxCapabilities, (request) => minimaxRequest(request, true),
  ),
  'minimax-h3-lite': workflowModel('minimax/h3-lite', minimaxCapabilities, (request) => minimaxRequest(request, false)),
}

export function createHiggsfieldVideoProvider(
  client: HiggsfieldClient,
  disabledModels: readonly string[],
  preferredModel?: string,
): VideoGenProvider | undefined {
  const { models, defaultModel } = enabledModelCatalog(HIGGSFIELD_VIDEO_MODELS, disabledModels, preferredModel)
  if (!defaultModel) return undefined
  const modelFor = (id: string = defaultModel) => models.find((model) => model.id === id)?.id
  return {
    id: 'higgsfield',
    defaultModel,
    models,
    referencePublisher: client,
    capabilities: videoModels[defaultModel].capabilities,
    capabilitiesFor: (model) => videoModels[modelFor(model) ?? defaultModel].capabilities,
    async generate(request) {
      const id = modelFor(request.model)
      if (!id) throw new VideoGenError('INVALID_REQUEST', 'Select an enabled Higgsfield video model')
      const model = videoModels[id]
      const { endpoint, payload } = model.request({ ...request, model: id })
      const providerTaskId = await client.submit(endpoint, payload, request.idempotencyKey)
      return { kind: 'pending', providerTaskId }
    },
    async checkTask(providerTaskId) {
      const task = await client.checkTask(providerTaskId)
      if (!task) return { kind: 'pending', providerTaskId }
      return { kind: 'completed', videos: [await client.download(task.video?.url, 'video', 'video/mp4')] }
    },
  }
}
