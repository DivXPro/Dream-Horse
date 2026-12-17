import type { CanvasCard } from '@dreamloom/script-core'
import { imageModelMaxReferences, imageModelRequest, resolveImageModel } from '../imagegen/model-selection.js'
import type { CreateImageJobBody, ImageGenProvidersResponse } from '../imagegen/api.js'
import { imageSizeForAspectRatio } from '../production/reference-config.js'
import { videoDuration, type CreateVideoJobBody, type VideoGenCapabilitiesDto } from '../videogen/api.js'
import { cardAsset, outputKind, type Cards } from './cards.js'

export const ratios = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const

export function generationInputs(card: CanvasCard, cards: Cards) {
  const prompts: string[] = []
  const assets = { image: [] as string[], video: [] as string[], audio: [] as string[] }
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
      if (assetId) assets[kind].push(assetId)
      else missing = true
    }
  }
  if (card.text?.trim()) prompts.push(card.text.trim())
  return { prompt: prompts.join('\n'), missing, ...assets }
}

type Inputs = ReturnType<typeof generationInputs>

export function imageRequest(card: CanvasCard, inputs: Inputs, config: ImageGenProvidersResponse) {
  const selection = card.imageModel ?? config.modelDefaults?.generation
  const model = resolveImageModel(config.providers, config.defaultProvider, selection)
  const ratio = ratios.find((item) => item === card.aspectRatio) ?? '1:1'
  const supported = inputs.image.length
    ? inputs.image.length <= imageModelMaxReferences(model)
    : model.capabilities?.modes.includes('text_to_image')
  const body: CreateImageJobBody = {
    ...imageModelRequest(model), prompt: inputs.prompt, size: imageSizeForAspectRatio(ratio),
    targetAssetType: 'production_image', refId: card.id,
    ...(inputs.image.length ? { mode: 'image_to_image', referenceAssetIds: inputs.image } : { mode: 'text_to_image' }),
  }
  return { body, selection, ratio, available: model.available, supported }
}

export function videoRequest(card: CanvasCard, inputs: Inputs, caps: VideoGenCapabilitiesDto) {
  const { image, video, audio, prompt } = inputs
  const mediaCount = image.length + video.length + audio.length
  const mode = mediaCount ? 'image_to_video' : 'text_to_video'
  const frames = image.length > 0 && image.length <= caps.maxFrames &&
    (image.length === 1 || caps.supports.lastFrame) && !caps.minReferenceImages &&
    (!video.length && !audio.length || caps.supports.mixedReferences)
  const references = frames ? [] : image
  const supported = caps.modes.includes(mode) &&
    references.length >= (caps.minReferenceImages ?? 0) && references.length <= (caps.maxReferenceImages ?? 0) &&
    video.length >= (caps.minReferenceVideos ?? 0) && video.length <= (caps.maxReferenceVideos ?? 0) &&
    audio.length <= (caps.maxReferenceAudios ?? 0) &&
    image.length <= (caps.maxTotalImages ?? Infinity) && mediaCount <= (caps.maxTotalReferences ?? Infinity)
  const aspectRatio = caps.aspectRatios.find((ratio) => ratio === card.aspectRatio) ?? caps.aspectRatios[0]
  const resolution = caps.resolutions.find((item) => item === card.resolution) ?? caps.resolutions[0]
  const durationSec = videoDuration(card.durationSec ?? 5, caps)
  const body: CreateVideoJobBody = {
    prompt, mode, autoReferences: false, durationSec,
    ...(aspectRatio && { aspectRatio }), ...(resolution && { resolution }),
    ...(frames && image[0] && { firstFrameAssetId: image[0] }),
    ...(frames && image[1] && { lastFrameAssetId: image[1] }),
    ...(references.length && { referenceImageAssetIds: references }),
    ...(video.length && { referenceVideoAssetIds: video }),
    ...(audio.length && { referenceAudioAssetIds: audio }),
  }
  return { body, frames, supported, aspectRatio, resolution, durationSec }
}
