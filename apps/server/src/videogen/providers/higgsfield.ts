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

const seedanceCapabilities: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  resolutions: ['480p', '720p', '1080p'],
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
  },
  execution: 'async',
}

const seedanceDraftCapabilities: VideoGenCapabilities = {
  ...seedanceCapabilities,
  resolutions: ['480p'],
}

const klingCapabilities: VideoGenCapabilities = {
  modes: ['text_to_video', 'image_to_video'],
  resolutions: ['720p', '1080p'],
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
  supports: { ...seedanceCapabilities.supports, videoEdit: true },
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
  supports: { ...seedanceCapabilities.supports, audio: false, keyframes: false },
  execution: 'async',
}

function requiredUrl(ref: { url?: string }): string {
  if (!ref.url) throw new VideoGenError('INVALID_REQUEST', 'Higgsfield reference media requires a public HTTPS URL')
  return ref.url
}

function seedanceRequest(request: VideoGenRequest, draft = false) {
  const [first, last] = request.keyframeUrls?.length
    ? request.keyframeUrls
    : [request.frameUrls?.first, request.frameUrls?.last]
  const images = request.referenceImageUrls ?? []
  const videos = (request.referenceVideos ?? []).map(requiredUrl)
  const audios = (request.referenceAudios ?? []).map(requiredUrl)
  const withReferences = images.length + videos.length + audios.length > 0
  const aspectRatio = nearestAspectRatio(request.aspectRatio, seedanceCapabilities.aspectRatios)
  const prompt = request.compiled?.prompt ?? (withReferences ? compileSeedancePrompt({
    prompt: request.prompt,
    imageLabels: images.map((_, index) => request.referenceImageLabels?.[index] ?? `参考图 ${index + 1}`),
    imageUsages: request.referenceImageUsages,
    videoLabels: (request.referenceVideos ?? []).map((item, index) => item.label ?? `参考视频 ${index + 1}`),
    audioLabels: (request.referenceAudios ?? []).map((item, index) => item.label ?? `参考音频 ${index + 1}`),
  }).prompt : request.prompt)
  const payload = {
    prompt,
    duration: Math.round(request.durationSec),
    resolution: draft ? '480p' : request.resolution,
    ...(draft ? { draft: true } : {}),
    ...(request.options.audio !== undefined ? { generate_audio: request.options.audio } : {}),
  }
  if (first) {
    return {
      workflow: 'image-to-video',
      payload: { ...payload, image_url: first, ...(last ? { end_image_url: last } : {}) },
    }
  }
  return {
    workflow: withReferences ? 'reference-to-video' : 'text-to-video',
    payload: {
      ...payload,
      aspect_ratio: aspectRatio,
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

const videoModels = {
  'seedance-2.5': {
    endpoint: 'bytedance/seedance-2.5',
    capabilities: seedanceCapabilities,
    request: seedanceRequest,
  },
  [HIGGSFIELD_SEEDANCE_DRAFT_MODEL]: {
    endpoint: 'bytedance/seedance-2.5',
    capabilities: seedanceDraftCapabilities,
    request: (request: VideoGenRequest) => seedanceRequest(request, true),
  },
  'kling-4.0': {
    endpoint: 'kling-video/v4.0',
    capabilities: klingCapabilities,
    request: klingRequest,
  },
  'minimax-h3-highspeed': {
    endpoint: 'minimax/h3-highspeed',
    capabilities: minimaxCapabilities,
    request: (request: VideoGenRequest) => minimaxRequest(request, true),
  },
  'minimax-h3-lite': {
    endpoint: 'minimax/h3-lite',
    capabilities: minimaxCapabilities,
    request: (request: VideoGenRequest) => minimaxRequest(request, false),
  },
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
      const { workflow, payload } = model.request(request)
      const providerTaskId = await client.submit(`${model.endpoint}/${workflow}`, payload, request.idempotencyKey)
      return { kind: 'pending', providerTaskId }
    },
    async checkTask(providerTaskId) {
      const task = await client.checkTask(providerTaskId)
      if (!task) return { kind: 'pending', providerTaskId }
      return { kind: 'completed', videos: [await client.download(task.video?.url, 'video', 'video/mp4')] }
    },
  }
}
