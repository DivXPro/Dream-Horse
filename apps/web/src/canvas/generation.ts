import type { CanvasCard } from '@dreamloom/script-core'
import { videoDuration, type CreateVideoJobBody, type VideoGenCapabilitiesDto } from '../videogen/api.js'
import { cardAsset, outputKind, type Cards } from './cards.js'

export type VideoMode = 'reference' | 'frames' | 'extend'
export type VideoMediaKind = 'image' | 'video' | 'audio'
export type VideoInputRole = 'reference' | 'firstFrame' | 'lastFrame' | 'originalVideo' | 'invalid'

export type VideoIssue =
  | { code: 'modeUnavailable'; mode: VideoMode }
  | { code: 'textUnsupported' }
  | { code: 'mediaUnsupported' }
  | { code: 'firstFrameRequired' }
  | { code: 'sourceVideoRequired' }
  | { code: 'lastFrameUnsupported' }
  | { code: 'inputNotAccepted'; mode: VideoMode; kind: VideoMediaKind }
  | { code: 'limit'; mode: VideoMode; kind: VideoMediaKind; max: number; count: number }
  | { code: 'minimum'; mode: VideoMode; kind: VideoMediaKind; min: number; count: number }
  | { code: 'totalReference'; mode: VideoMode; max: number; count: number }

export type VideoInputState = {
  role: VideoInputRole
  issue?: VideoIssue
}

export function generationInputs(card: CanvasCard, cards: Cards) {
  const prompts: string[] = []
  const assets = { image: [] as string[], video: [] as string[], audio: [] as string[] }
  const media: { sourceId: string; kind: VideoMediaKind; assetId: string }[] = []
  let missing = false
  for (const id of card.inputs) {
    const source = cards[id]
    if (!source) continue
    const kind = outputKind(source.kind)
    if (kind === 'text') {
      if (!source.text?.trim()) missing = true
      else prompts.push(source.text.trim())
    } else if (kind !== 'stage') {
      const assetId = cardAsset(source, cards)
      if (assetId) {
        assets[kind].push(assetId)
        media.push({ sourceId: source.id, kind, assetId })
      } else {
        missing = true
      }
    }
  }
  if (card.text?.trim()) prompts.push(card.text.trim())
  return { prompt: prompts.join('\n'), missing, ...assets, media }
}

type Inputs = ReturnType<typeof generationInputs>

export function availableVideoModes(caps: VideoGenCapabilitiesDto): VideoMode[] {
  const modes: VideoMode[] = ['reference']
  if (caps.maxFrames > 0) modes.push('frames')
  if (caps.supports.videoExtend === true) modes.push('extend')
  return modes
}

function legacyVideoMode(inputs: Inputs, caps: VideoGenCapabilitiesDto): VideoMode {
  const framesEligible = inputs.image.length > 0 && inputs.image.length <= caps.maxFrames &&
    (inputs.image.length === 1 || caps.supports.lastFrame) && !caps.minReferenceImages &&
    !inputs.video.length && !inputs.audio.length
  return framesEligible ? 'frames' : 'reference'
}

export function videoModeFor(card: CanvasCard, inputs: Inputs, caps: VideoGenCapabilitiesDto): VideoMode {
  return card.videoMode ?? legacyVideoMode(inputs, caps)
}

function mediaCounts(media: Inputs['media']): Record<VideoMediaKind, number> {
  const counts: Record<VideoMediaKind, number> = { image: 0, video: 0, audio: 0 }
  for (const entry of media) counts[entry.kind]++
  return counts
}

export function videoRequest(card: CanvasCard, inputs: Inputs, caps: VideoGenCapabilitiesDto) {
  const mode = videoModeFor(card, inputs, caps)
  const aspectRatio = caps.aspectRatios.find((ratio) => ratio === card.aspectRatio) ?? caps.aspectRatios[0]
  const resolution = caps.resolutions.find((item) => item === card.resolution) ?? caps.resolutions[0]
  const durationSec = videoDuration(card.durationSec ?? 5, caps)
  const issues: VideoIssue[] = []
  const issueKeys = new Set<string>()
  const addIssue = (issue: VideoIssue) => {
    const key = JSON.stringify(issue)
    if (issueKeys.has(key)) return
    issueKeys.add(key)
    issues.push(issue)
  }
  const inputStates: Record<string, VideoInputState> = {}
  const frames: string[] = []
  const body: CreateVideoJobBody = {
    prompt: inputs.prompt,
    mode: 'text_to_video',
    autoReferences: false,
    durationSec,
    ...(aspectRatio && { aspectRatio }),
    ...(resolution && { resolution }),
  }

  if (!availableVideoModes(caps).includes(mode)) {
    const issue: VideoIssue = { code: 'modeUnavailable', mode }
    addIssue(issue)
    for (const entry of inputs.media) {
      inputStates[entry.sourceId] = { role: 'invalid', issue }
    }
    return { body, frames, mode, supported: false, issues, inputStates, aspectRatio, resolution, durationSec }
  }

  const kindCounts = mediaCounts(inputs.media)
  const mediaCount = inputs.media.length

  if (mode === 'reference') {
    const backendMode = mediaCount > 0 ? 'image_to_video' : 'text_to_video'
    body.mode = backendMode
    if (!caps.modes.includes(backendMode)) {
      addIssue(backendMode === 'text_to_video' ? { code: 'textUnsupported' } : { code: 'mediaUnsupported' })
    }
    const limits: Record<VideoMediaKind, number> = {
      image: Math.min(caps.maxReferenceImages ?? 0, caps.maxTotalImages ?? Number.POSITIVE_INFINITY),
      video: caps.maxReferenceVideos ?? 0,
      audio: caps.maxReferenceAudios ?? 0,
    }
    for (const kind of ['image', 'video', 'audio'] as const) {
      if (kindCounts[kind] > limits[kind]) {
        addIssue({ code: 'limit', mode, kind, max: limits[kind], count: kindCounts[kind] })
      }
    }
    const totalLimit = caps.maxTotalReferences ?? Number.POSITIVE_INFINITY
    if (mediaCount > totalLimit) {
      addIssue({ code: 'totalReference', mode, max: totalLimit, count: mediaCount })
    }
    const minImage = caps.minReferenceImages ?? 0
    if (kindCounts.image < minImage) {
      addIssue({ code: 'minimum', mode, kind: 'image', min: minImage, count: kindCounts.image })
    }
    const minVideo = caps.minReferenceVideos ?? 0
    if (kindCounts.video < minVideo) {
      addIssue({ code: 'minimum', mode, kind: 'video', min: minVideo, count: kindCounts.video })
    }
    const offsets: Record<VideoMediaKind, number> = { image: 0, video: 0, audio: 0 }
    for (const entry of inputs.media) {
      const index = offsets[entry.kind]++
      inputStates[entry.sourceId] = index >= limits[entry.kind]
        ? {
            role: 'invalid',
            issue: { code: 'limit', mode, kind: entry.kind, max: limits[entry.kind], count: kindCounts[entry.kind] },
          }
        : { role: 'reference' }
    }
    let acceptedCount = 0
    for (const entry of inputs.media) {
      if (inputStates[entry.sourceId]?.role === 'invalid') continue
      if (acceptedCount >= totalLimit) {
        inputStates[entry.sourceId] = {
          role: 'invalid',
          issue: { code: 'totalReference', mode, max: totalLimit, count: mediaCount },
        }
        continue
      }
      acceptedCount++
    }
    const accepted = (kind: VideoMediaKind) => inputs.media
      .filter((entry) => entry.kind === kind && inputStates[entry.sourceId]?.role === 'reference')
      .map((entry) => entry.assetId)
    const acceptedImages = accepted('image')
    const acceptedVideos = accepted('video')
    const acceptedAudios = accepted('audio')
    if (acceptedImages.length) body.referenceImageAssetIds = acceptedImages
    if (acceptedVideos.length) body.referenceVideoAssetIds = acceptedVideos
    if (acceptedAudios.length) body.referenceAudioAssetIds = acceptedAudios
  } else if (mode === 'frames') {
    body.mode = 'image_to_video'
    if (!caps.modes.includes('image_to_video')) addIssue({ code: 'mediaUnsupported' })
    const acceptedFrames: string[] = []
    let imageIndex = 0
    for (const entry of inputs.media) {
      if (entry.kind === 'image') {
        const index = imageIndex++
        if (index === 0) {
          acceptedFrames.push(entry.assetId)
          inputStates[entry.sourceId] = { role: 'firstFrame' }
        } else if (index === 1 && caps.maxFrames >= 2 && caps.supports.lastFrame) {
          acceptedFrames.push(entry.assetId)
          inputStates[entry.sourceId] = { role: 'lastFrame' }
        } else if (index === 1 && caps.maxFrames >= 2) {
          inputStates[entry.sourceId] = { role: 'invalid', issue: { code: 'lastFrameUnsupported' } }
        } else {
          inputStates[entry.sourceId] = {
            role: 'invalid',
            issue: { code: 'limit', mode, kind: 'image', max: caps.maxFrames, count: kindCounts.image },
          }
        }
      } else {
        inputStates[entry.sourceId] = {
          role: 'invalid',
          issue: { code: 'inputNotAccepted', mode, kind: entry.kind },
        }
      }
    }
    if (kindCounts.image === 0) addIssue({ code: 'firstFrameRequired' })
    if (kindCounts.image > caps.maxFrames) {
      addIssue({ code: 'limit', mode, kind: 'image', max: caps.maxFrames, count: kindCounts.image })
    }
    if (kindCounts.image >= 2 && caps.maxFrames >= 2 && !caps.supports.lastFrame) {
      addIssue({ code: 'lastFrameUnsupported' })
    }
    for (const kind of ['video', 'audio'] as const) {
      if (kindCounts[kind] > 0) addIssue({ code: 'inputNotAccepted', mode, kind })
    }
    frames.push(...acceptedFrames)
    if (acceptedFrames[0]) body.firstFrameAssetId = acceptedFrames[0]
    if (acceptedFrames[1]) body.lastFrameAssetId = acceptedFrames[1]
  } else {
    body.mode = 'image_to_video'
    body.videoOperation = 'extend'
    if (!caps.modes.includes('image_to_video')) addIssue({ code: 'mediaUnsupported' })
    const acceptedVideos: string[] = []
    let videoIndex = 0
    for (const entry of inputs.media) {
      if (entry.kind === 'video') {
        const index = videoIndex++
        if (index === 0) {
          acceptedVideos.push(entry.assetId)
          inputStates[entry.sourceId] = { role: 'originalVideo' }
        } else {
          inputStates[entry.sourceId] = {
            role: 'invalid',
            issue: { code: 'limit', mode, kind: 'video', max: 1, count: kindCounts.video },
          }
        }
      } else {
        inputStates[entry.sourceId] = {
          role: 'invalid',
          issue: { code: 'inputNotAccepted', mode, kind: entry.kind },
        }
      }
    }
    if (kindCounts.video === 0) addIssue({ code: 'sourceVideoRequired' })
    if (kindCounts.video > 1) addIssue({ code: 'limit', mode, kind: 'video', max: 1, count: kindCounts.video })
    for (const kind of ['image', 'audio'] as const) {
      if (kindCounts[kind] > 0) addIssue({ code: 'inputNotAccepted', mode, kind })
    }
    if (acceptedVideos.length) body.referenceVideoAssetIds = acceptedVideos
  }

  return {
    body,
    frames,
    mode,
    supported: issues.length === 0,
    issues,
    inputStates,
    aspectRatio,
    resolution,
    durationSec,
  }
}
