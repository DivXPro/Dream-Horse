import { HIGGSFIELD_AUDIO_TYPES, HIGGSFIELD_IMAGE_TYPES, HIGGSFIELD_VIDEO_TYPES } from '../../higgsfield/client.js'
import { VideoGenError } from '../errors.js'
import { nearestAspectRatio } from '../map.js'
import type { VideoGenCapabilities, VideoGenRequest } from '../types.js'

type VideoSpec = Pick<VideoGenCapabilities, 'resolutions' | 'durationRange' | 'aspectRatios' | 'maxFrames'> & {
  durationOptions?: number[]
  images?: number
  videos?: number
  audios?: number
  videoSeconds?: number
  audioSeconds?: number
  audio?: 'generate_audio' | 'sound'
  seed?: [number, number]
  negativePrompt?: boolean
  edit?: boolean
  extend?: boolean
  requiresImage?: boolean
  requiresVideo?: boolean
}

const wide = ['16:9', '9:16']
const square = [...wide, '1:1']
const classic = [...square, '4:3', '3:4']
const cinema = [...classic, '21:9']
const seed: [number, number] = [0, 2_147_483_647]
const happyWan: VideoSpec = {
  resolutions: ['480p', '720p', '1080p'], aspectRatios: cinema, durationRange: [2, 45], maxFrames: 2,
  images: 50, videos: 10, audios: 10, videoSeconds: 45, audio: 'generate_audio', edit: true, extend: true,
}
const wan: VideoSpec = {
  resolutions: ['480p', '720p', '1080p'], aspectRatios: classic, durationRange: [2, 30], maxFrames: 2,
  images: 10, videos: 5, audios: 5, videoSeconds: 30, audioSeconds: 30, audio: 'generate_audio', seed,
}
const horse: VideoSpec = {
  resolutions: ['720p', '1080p'], aspectRatios: classic, durationRange: [3, 15], maxFrames: 1,
  images: 9, seed: [1, 2_147_483_646],
}
const ltx: VideoSpec = {
  resolutions: ['720p', '1080p'], aspectRatios: wide, durationRange: [6, 10], durationOptions: [6, 8, 10],
  maxFrames: 2, audio: 'generate_audio',
}
const kling: VideoSpec = {
  resolutions: ['1080p'], aspectRatios: square, durationRange: [5, 10], durationOptions: [5, 10], maxFrames: 1,
}
const omni: VideoSpec = {
  resolutions: ['720p', '1080p'], aspectRatios: square, durationRange: [3, 15],
  maxFrames: 2, images: 4, videos: 1, edit: true, requiresImage: true,
}
const genjutsu: VideoSpec = {
  resolutions: ['480p', '720p', '1080p'], aspectRatios: cinema, durationRange: [4, 30], maxFrames: 0,
  images: 8, videos: 1, edit: true, requiresImage: true, requiresVideo: true,
}

function capabilities(spec: VideoSpec): VideoGenCapabilities {
  const { resolutions, durationRange, durationOptions, aspectRatios, maxFrames, images, videos, audios } = spec
  return {
    modes: spec.requiresImage ? ['image_to_video'] : ['text_to_video', 'image_to_video'],
    resolutions, durationRange, aspectRatios, maxFrames,
    ...(durationOptions ? { durationOptions } : {}),
    frameInput: 'url',
    execution: 'async',
    referenceImageConstraint: { mimeTypes: HIGGSFIELD_IMAGE_TYPES },
    ...(images ? { maxReferenceImages: images, maxTotalImages: images } : {}),
    ...(spec.requiresVideo ? { minReferenceVideos: 1, minReferenceImages: 1 } : {}),
    ...(videos ? {
      maxReferenceVideos: videos,
      referenceVideoConstraint: {
        mimeTypes: HIGGSFIELD_VIDEO_TYPES,
        ...(spec.videoSeconds ? { maxTotalDurationSec: spec.videoSeconds } : {}),
      },
    } : {}),
    ...(audios ? {
      maxReferenceAudios: audios,
      referenceAudioConstraint: {
        mimeTypes: HIGGSFIELD_AUDIO_TYPES,
        ...(spec.audioSeconds ? { maxTotalDurationSec: spec.audioSeconds } : {}),
      },
    } : {}),
    supports: {
      seed: !!spec.seed, negativePrompt: !!spec.negativePrompt, watermark: false,
      audio: !!spec.audio, cameraFixed: false, lastFrame: maxFrames === 2, keyframes: false,
      ...(spec.edit ? { videoEdit: true } : {}),
      ...(spec.extend ? { videoExtend: true } : {}),
    },
  }
}

export function requiredUrl(ref: { url?: string }): string {
  if (!ref.url) throw new VideoGenError('INVALID_REQUEST', 'Higgsfield reference media requires a public HTTPS URL')
  return ref.url
}

function videoInputs(request: VideoGenRequest, spec: VideoSpec) {
  const first = request.frameUrls?.first
  const last = request.frameUrls?.last
  const images = request.referenceImageUrls ?? []
  const videos = request.referenceVideos ?? []
  const audios = (request.referenceAudios ?? []).map(requiredUrl)
  const operation = request.videoOperation ?? 'generate'
  const source = operation === 'generate' ? undefined : videos.find((video) => video.role === 'edit') ?? videos[0]
  const references = videos.filter((video) => video !== source).map(requiredUrl)
  const ratio = nearestAspectRatio(request.aspectRatio, spec.aspectRatios)
  const payload: Record<string, unknown> = { prompt: request.prompt, duration: request.durationSec, resolution: request.resolution }
  if (spec.seed && request.seed !== undefined) {
    if (!Number.isInteger(request.seed) || request.seed < spec.seed[0] || request.seed > spec.seed[1]) {
      throw new VideoGenError('INVALID_REQUEST', `Seed must be between ${spec.seed.join(' and ')}`)
    }
    payload.seed = request.seed
  }
  if (spec.negativePrompt && request.options.negativePrompt) payload.negative_prompt = request.options.negativePrompt
  if (spec.audio && request.options.audio !== undefined) {
    payload[spec.audio] = spec.audio === 'sound' ? (request.options.audio ? 'on' : 'off') : request.options.audio
  }
  if (source) payload.video_url = requiredUrl(source)
  if (images.length) payload.image_urls = images
  if (references.length) payload.video_urls = references
  if (audios.length) payload.audio_urls = audios
  if (first) payload.image_url = first
  if (last) payload.end_image_url = last
  return { first, last, images, videos, audios, operation, ratio, payload }
}

type Inputs = ReturnType<typeof videoInputs>
type Route = (input: Inputs, request: VideoGenRequest) => string

function model(path: string, spec: VideoSpec, route: Route) {
  return {
    capabilities: capabilities(spec),
    request(request: VideoGenRequest) {
      const input = videoInputs(request, spec)
      const workflow = route(input, request)
      return { endpoint: workflow ? `${path}/${workflow}` : path, payload: input.payload }
    },
  }
}

function standardRoute({ first, last, images, videos, audios, ratio, payload }: Inputs) {
  if (last && !first) throw new VideoGenError('INVALID_REQUEST', 'A first frame is required with the last frame')
  payload.aspect_ratio = ratio
  if (first) return 'image-to-video'
  return images.length || videos.length || audios.length ? 'reference-to-video' : 'text-to-video'
}

function happyWanRoute(input: Inputs) {
  const { operation, videos, images, audios, payload, last, first, ratio } = input
  if (operation === 'generate') {
    if (!first && last) {
      payload.aspect_ratio = ratio
      return 'image-to-video'
    }
    return standardRoute(input)
  }
  if (videos.length !== 1 || (operation === 'extend' && (images.length || audios.length))) {
    throw new VideoGenError('INVALID_REQUEST', 'Happy Wan edits accept one source video and extensions accept only that video')
  }
  if (operation === 'extend') return 'video-extend'
  delete payload.duration
  return 'video-edit'
}

function horseRoute(input: Inputs) {
  const workflow = standardRoute(input)
  if (workflow !== 'text-to-video') delete input.payload.aspect_ratio
  return workflow
}

function wanLegacyRoute(input: Inputs) {
  const { first, images, videos, payload, ratio } = input
  const workflow = standardRoute(input)
  if (first) delete payload.aspect_ratio
  if ((images.length || videos.length) && (Number(payload.duration) > 10 || !wide.includes(ratio))) {
    throw new VideoGenError('INVALID_REQUEST', 'Wan 2.7 references require 16:9 or 9:16 and at most 10 seconds')
  }
  return workflow
}

function klingOmniRoute({ first, last, images, videos, payload, operation, ratio }: Inputs, request: VideoGenRequest) {
  payload.mode = payload.resolution === '720p' ? 'std' : 'pro'
  delete payload.resolution
  if (videos.length) {
    payload.video_urls = videos.map(requiredUrl)
    delete payload.video_url
    delete payload.sound
    if (operation === 'edit') {
      delete payload.duration
      return 'video-edit'
    }
    if (Number(payload.duration) > 10) throw new VideoGenError('INVALID_REQUEST', 'Kling video references allow up to 10 seconds')
    payload.aspect_ratio = ratio
    return 'video-reference'
  }
  payload.aspect_ratio = ratio
  if (request.model === 'kling-o3') payload.multi_shots = false
  if (images.length) return 'image-reference'
  if (!first) throw new VideoGenError('INVALID_REQUEST', 'Kling Omni requires a first frame or reference material')
  payload.first_frame_url = first
  if (last) payload.last_frame_url = last
  delete payload.image_url
  delete payload.end_image_url
  return 'first-last-frame'
}

function sourceVideoRoute({ videos, images, payload }: Inputs) {
  if (!videos.length || !images.length) {
    throw new VideoGenError('INVALID_REQUEST', 'This model requires a source video and at least one reference image')
  }
  payload.video_url = requiredUrl(videos[0]!)
  delete payload.video_urls
  delete payload.duration
  return ''
}

function motionControl(path: string) {
  return model(path, {
    ...genjutsu, resolutions: ['720p', '1080p'], images: 1, durationRange: [3, 30],
  }, (input, request) => {
    sourceVideoRoute(input)
    input.payload.image_url = input.images[0]
    delete input.payload.image_urls
    delete input.payload.resolution
    return request.resolution === '720p' ? 'std' : 'pro'
  })
}

function fixedResolutionRoute(input: Inputs) {
  const route = standardRoute(input)
  delete input.payload.resolution
  delete input.payload.aspect_ratio
  return route
}

function ltxModel(tier: 'fast' | 'pro', spec: VideoSpec) {
  return model('lightricks/ltx-2.5', spec, (input) => `${standardRoute(input)}/${tier}`)
}

export const additionalVideoModels = {
  'happy-wan': model('alibaba/happy-wan', happyWan, happyWanRoute),
  'happy-wan-prime': model('alibaba/happy-wan-prime', happyWan, happyWanRoute),
  'wan-3.0': model('alibaba/wan-3.0', wan, standardRoute),
  'wan-3.0-prime': model('alibaba/wan-3.0-prime', wan, standardRoute),
  'happy-horse-1.0': model('alibaba/happy-horse', horse, horseRoute),
  'happy-horse-1.1': model('alibaba/happy-horse/v1.1', horse, horseRoute),
  'magi-2': model('sand/magi-2', {
    ...wan, resolutions: ['1080p'], aspectRatios: cinema, durationRange: [4, 30], seed: [0, 4_294_967_295],
  }, standardRoute),
  'cinema-studio-4.0': model('higgsfield/cinema-studio/4.0', {
    resolutions: ['480p', '720p'], aspectRatios: cinema, durationRange: [4, 30], maxFrames: 0,
    images: 30, videos: 10, audios: 10, audio: 'generate_audio',
  }, ({ payload, ratio }) => {
    payload.aspect_ratio = ratio
    return ''
  }),
  'grok-imagine-video-1.5': model('xai/grok-imagine-video/v1.5/reference-to-video', {
    resolutions: ['480p', '720p', '1080p'], aspectRatios: [...classic, '3:2', '2:3'], durationRange: [1, 15],
    maxFrames: 1, images: 7, audios: 1,
  }, ({ payload, ratio, audios }) => {
    payload.aspect_ratio = ratio
    if (audios.length) payload.audio_url = audios[0]
    delete payload.audio_urls
    return ''
  }),
  'ltx-2.5-fast': ltxModel('fast', { ...ltx, resolutions: ['720p', '1080p', '2k', '4k'] }),
  'ltx-2.5-pro': ltxModel('pro', ltx),
  'pixverse-v6': model('pixverse/v6', {
    resolutions: ['720p', '1080p'], aspectRatios: classic, durationRange: [1, 15], maxFrames: 2,
    seed, audio: 'generate_audio', negativePrompt: true,
  }, ({ payload, first, last, ratio }) => {
    if (last && !first) throw new VideoGenError('INVALID_REQUEST', 'PixVerse requires a first frame with the last frame')
    if (first) return 'image-to-video'
    payload.aspect_ratio = ratio
    return 'text-to-video'
  }),
  'wan-2.7': model('wan/v2.7', {
    resolutions: ['720p', '1080p'], aspectRatios: classic, durationRange: [2, 15], maxFrames: 2,
    images: 9, videos: 3, seed: [1, 2_147_483_646], negativePrompt: true,
  }, wanLegacyRoute),
  'wan-2.6': model('wan/v2.6', {
    resolutions: ['720p', '1080p'], aspectRatios: classic, durationRange: [5, 15], durationOptions: [5, 10, 15],
    maxFrames: 1, videos: 3,
  }, ({ first, videos, payload, ratio }) => {
    if (!videos.length) return first ? 'image-to-video' : 'text-to-video'
    if (Number(payload.duration) > 10) throw new VideoGenError('INVALID_REQUEST', 'Wan 2.6 video references allow up to 10 seconds')
    payload.aspect_ratio = ratio
    return 'reference-to-video'
  }),
  'kling-3.0': model('kling-video/v3.0', {
    resolutions: ['720p', '1080p', '4k'], aspectRatios: square, durationRange: [3, 15], maxFrames: 2, audio: 'sound',
  }, ({ first, last, payload, ratio }) => {
    const tier = payload.resolution === '4k' ? '4k' : payload.resolution === '1080p' ? 'pro' : 'std'
    delete payload.resolution
    if (last && !first) throw new VideoGenError('INVALID_REQUEST', 'Kling 3.0 requires a first frame with the last frame')
    if (last) payload.last_image_url = last
    delete payload.end_image_url
    if (!first) payload.aspect_ratio = ratio
    return `${tier}/${first ? 'image-to-video' : 'text-to-video'}`
  }),
  'kling-3.0-turbo': model('kling-video/v3.0-turbo', {
    resolutions: ['720p', '1080p'], aspectRatios: square, durationRange: [3, 15], maxFrames: 1,
  }, ({ first, payload, ratio }) => {
    if (first) return 'image-to-video'
    payload.aspect_ratio = ratio
    return 'text-to-video'
  }),
  'kling-2.6-pro': model('kling-video/v2.6/pro', { ...kling, audio: 'sound' }, (input) => {
    delete input.payload.resolution
    return standardRoute(input)
  }),
  'kling-2.5-turbo-standard': model('kling-video/v2.5-turbo/standard', {
    ...kling, resolutions: ['720p'], requiresImage: true, negativePrompt: true,
  }, (input) => {
    if (!input.first) throw new VideoGenError('INVALID_REQUEST', 'Kling 2.5 Turbo Standard requires a first frame')
    return fixedResolutionRoute(input)
  }),
  'kling-2.5-turbo-pro': model('kling-video/v2.5-turbo/pro', { ...kling, aspectRatios: wide, negativePrompt: true }, fixedResolutionRoute),
  'minimax-hailuo-2.3': model('minimax/hailuo-2.3/standard', {
    resolutions: ['768p'], aspectRatios: wide, durationRange: [6, 10], durationOptions: [6, 10], maxFrames: 1,
  }, fixedResolutionRoute),
  'kling-o3': model('kling-video/o3', { ...omni, audio: 'sound' }, klingOmniRoute),
  'kling-o1': model('kling-video/omni', {
    ...omni, durationRange: [5, 10], durationOptions: [5, 10],
  }, klingOmniRoute),
  'kling-3.0-motion-control': motionControl('kling-video/v3/motion-control'),
  'kling-2.6-motion-control': motionControl('kling-video/motion-control'),
  genjutsu: model('higgsfield/genjutsu/motion-transfer/v1.0', genjutsu, sourceVideoRoute),
  'genjutsu-light': model('higgsfield/genjutsu-light/motion-transfer/v1.0', { ...genjutsu, durationRange: [4, 4] }, sourceVideoRoute),
  'genjutsu-object-swap': model('higgsfield/genjutsu/object-swap/v1.0', genjutsu, sourceVideoRoute),
  'genjutsu-light-object-swap': model('higgsfield/genjutsu-light/object-swap/v1.0', {
    ...genjutsu, durationRange: [4, 15],
  }, sourceVideoRoute),
}
