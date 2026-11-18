import { VideoGenError } from '../errors.js'

export type KlingPromptElement = {
  id: string
  name: string
  label?: string
  purpose?: string
  scope?: string
  aliases?: string[]
}

export type KlingPromptImage = {
  id: string
  label: string
  purpose?: string
  scope?: string
}

export type KlingPromptVideo = {
  id: string
  label: string
  role: 'feature' | 'edit'
}

export type KlingPromptVoice = {
  id: string
  label: string
  speakerName?: string
}

export type KlingCompilerInput = {
  prompt: string
  elements: KlingPromptElement[]
  images: KlingPromptImage[]
  videos: KlingPromptVideo[]
  voices: KlingPromptVoice[]
  limits?: {
    maxElements?: number
    maxVoices?: number
    maxImages?: number
    maxVideos?: number
    maxTotal?: number
  }
}

export type KlingCompiledPrompt = {
  prompt: string
  elements: { index: number; id: string; label: string; purpose: string; scope: string }[]
  images: { index: number; id: string; label: string; purpose: string; scope: string }[]
  videos: { index: number; id: string; label: string; role: 'feature' | 'edit' }[]
  voices: { slot: string; id: string; label: string }[]
}

const PROMPT_MAX = 2500

function checkLimit(label: string, count: number, limit: number | undefined): void {
  if (limit !== undefined && count > limit) {
    throw new VideoGenError('INVALID_REQUEST', `kling prompt accepts at most ${limit} ${label}`)
  }
}

function uniqueById<T extends { id: string }>(label: string, items: T[]): void {
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.id)) {
      throw new VideoGenError('INVALID_REQUEST', `duplicate kling ${label} reference: ${item.id}`)
    }
    seen.add(item.id)
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Replace explicit entity names with their stable Omni references. Names are
 * applied longest-first so "林晚" never eats "林晚秋"; already-emitted @refs
 * contain no names, so repeated passes cannot cascade.
 */
function bindNames(prompt: string, elements: KlingPromptElement[]): string {
  const names = new Map<string, string>()
  elements.forEach((element, elementIndex) => {
    const ref = `@element_${elementIndex + 1}`
    for (const rawName of [element.name, ...(element.aliases ?? [])]) {
      const name = rawName.trim()
      if (name.length === 0) continue
      const prior = names.get(name)
      if (prior && prior !== ref) {
        throw new VideoGenError('INVALID_REQUEST', `ambiguous kling subject name: ${name}`)
      }
      names.set(name, ref)
    }
  })
  const ordered = [...names].sort(([a], [b]) => b.length - a.length)
  let next = prompt
  for (const [name, ref] of ordered) {
    const startsAsciiWord = /^[A-Za-z0-9]/.test(name)
    const endsAsciiWord = /[A-Za-z0-9]$/.test(name)
    const pattern = new RegExp(
      `${startsAsciiWord ? '(?<![A-Za-z0-9])' : ''}${escapeRegExp(name)}${endsAsciiWord ? '(?![A-Za-z0-9])' : ''}`,
      'g',
    )
    next = next.replace(pattern, ref)
  }
  return next
}

function validateExistingReferences(
  prompt: string,
  counts: { elements: number; images: number; videos: number; voices: number; hasEditVideo: boolean },
): string {
  let next = prompt.replace(/@voice_(\d+)/g, (match, raw: string) => {
    const index = Number(raw)
    if (index < 1 || index > counts.voices) {
      throw new VideoGenError('INVALID_REQUEST', `unknown kling voice reference: ${match}`)
    }
    return `@${index}`
  })
  const checks: [RegExp, number, string][] = [
    [/@element_(\d+)/g, counts.elements, 'element'],
    [/@image_(\d+)/g, counts.images, 'image'],
    [/@video_(\d+)/g, counts.videos, 'video'],
  ]
  for (const [pattern, count, label] of checks) {
    next = next.replace(pattern, (match, raw: string) => {
      const index = Number(raw)
      if (index < 1 || index > count) {
        throw new VideoGenError('INVALID_REQUEST', `unknown kling ${label} reference: ${match}`)
      }
      return match
    })
  }
  next = next.replace(/@base_(\d+)/g, (match, raw: string) => {
    if (Number(raw) !== 1 || !counts.hasEditVideo) {
      throw new VideoGenError('INVALID_REQUEST', `unknown kling base video reference: ${match}`)
    }
    return match
  })
  // Numeric references that exceed the voice slots are unknown too.
  next = next.replace(/@(\d+)/g, (match, raw: string) => {
    const index = Number(raw)
    if (index < 1 || index > counts.voices) {
      throw new VideoGenError('INVALID_REQUEST', `unknown kling voice reference: ${match}`)
    }
    return match
  })
  return next
}

/**
 * Pure Kling 4.0 prompt compiler. It owns reference numbering and the material
 * legend; adapters only map the returned ids to `contents`.
 */
export function compileKlingPrompt(input: KlingCompilerInput): KlingCompiledPrompt {
  const limits = input.limits ?? {}
  checkLimit('subjects', input.elements.length, limits.maxElements)
  checkLimit('voices', input.voices.length, limits.maxVoices)
  checkLimit('images', input.images.length, limits.maxImages)
  checkLimit('videos', input.videos.length, limits.maxVideos)
  checkLimit(
    'reference materials',
    input.elements.length + input.voices.length + input.images.length + input.videos.length,
    limits.maxTotal,
  )
  uniqueById('element', input.elements)
  uniqueById('image', input.images)
  uniqueById('video', input.videos)
  uniqueById('voice', input.voices)

  const elements = input.elements.map((element, index) => ({
    index: index + 1,
    id: element.id,
    label: element.label ?? `主体 ${index + 1}`,
    purpose: element.purpose ?? '角色身份与外观',
    scope: element.scope ?? '全片',
  }))
  const images = input.images.map((image, index) => ({
    index: index + 1,
    id: image.id,
    label: image.label,
    purpose: image.purpose ?? '外观参考',
    scope: image.scope ?? '全片',
  }))
  const videos = input.videos.map((video, index) => ({
    index: index + 1,
    id: video.id,
    label: video.label,
    role: video.role,
  }))
  const voices = input.voices.map((voice, index) => ({
    slot: String(index + 1),
    id: voice.id,
    label: voice.label,
  }))

  let prompt = input.prompt
  // Voice labels ("音色「林晚」") bind to the numeric slot; character names are
  // bound to @element_n afterwards, so speakers stay visually bound while
  // audio binds @n.
  input.voices.forEach((voice, index) => {
    const candidates = new Set(
      [
        voice.label,
        ...(voice.speakerName
          ? [`声音:${voice.speakerName}`, `声音「${voice.speakerName}」`, `音色「${voice.speakerName}」`]
          : []),
      ].filter((value) => value.trim().length > 0),
    )
    for (const candidate of candidates) {
      prompt = prompt.split(candidate).join(`@${index + 1}`)
    }
  })
  prompt = bindNames(prompt, input.elements)
  prompt = validateExistingReferences(prompt, {
    elements: input.elements.length,
    images: input.images.length,
    videos: input.videos.filter((video) => video.role === 'feature').length,
    voices: input.voices.length,
    hasEditVideo: input.videos.some((video) => video.role === 'edit'),
  })

  const legend: string[] = []
  for (const element of elements) {
    legend.push(
      `@element_${element.index}=${element.label}(用途:${element.purpose};作用范围:${element.scope})`,
    )
  }
  for (const image of images) {
    legend.push(`@image_${image.index}=${image.label}(用途:${image.purpose};作用范围:${image.scope})`)
  }
  let featureIndex = 0
  for (const video of videos) {
    if (video.role === 'edit') {
      legend.push(`@base_1=${video.label}(用途:待编辑视频;作用范围:全片)`)
    } else {
      featureIndex += 1
      legend.push(`@video_${featureIndex}=${video.label}(用途:动作/运镜参考;作用范围:全片)`)
    }
  }
  for (const voice of voices) {
    legend.push(`@${voice.slot}=${voice.label}(用途:对白音色;作用范围:该角色对白)`)
  }
  const finalPrompt = legend.length > 0 ? `${prompt}\n\n参考素材:${legend.join(';')}。` : prompt
  if (finalPrompt.length > PROMPT_MAX) {
    throw new VideoGenError('INVALID_REQUEST', `kling prompt exceeds ${PROMPT_MAX} chars after material binding`)
  }
  return { prompt: finalPrompt, elements, images, videos, voices }
}
