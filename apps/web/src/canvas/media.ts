import { UiError } from '../i18n/ui-error.js'

export type MediaKind = 'image' | 'video' | 'audio'

const mimeByExtension: Record<string, string> = {
  '3g2': 'video/3gpp2',
  '3gp': 'video/3gpp',
  aac: 'audio/aac',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  amr: 'audio/amr',
  apng: 'image/apng',
  avi: 'video/x-msvideo',
  avif: 'image/avif',
  bmp: 'image/bmp',
  caf: 'audio/x-caf',
  f4v: 'video/mp4',
  flac: 'audio/flac',
  flv: 'video/x-flv',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  ico: 'image/x-icon',
  jfif: 'image/jpeg',
  jpe: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  jxl: 'image/jxl',
  m2ts: 'video/mp2t',
  m4a: 'audio/mp4',
  m4b: 'audio/mp4',
  m4v: 'video/x-m4v',
  mid: 'audio/midi',
  midi: 'audio/midi',
  mka: 'audio/x-matroska',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
  mts: 'video/mp2t',
  oga: 'audio/ogg',
  ogg: 'audio/ogg',
  ogv: 'video/ogg',
  opus: 'audio/ogg',
  png: 'image/png',
  svg: 'image/svg+xml',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  wav: 'audio/wav',
  weba: 'audio/webm',
  webm: 'video/webm',
  webp: 'image/webp',
  wma: 'audio/x-ms-wma',
  wmv: 'video/x-ms-wmv',
}

const genericTypes = new Set(['', 'application/octet-stream', 'application/unknown', 'binary/octet-stream'])
const ambiguousTypes = new Set([
  'application/mp4',
  'application/ogg',
  'application/x-flv',
  'application/x-matroska',
  'application/x-msvideo',
  'application/x-ms-wmv',
])

function extensionOf(name: string) {
  const index = name.lastIndexOf('.')
  return index < 0 ? '' : name.slice(index + 1).toLowerCase()
}

function kindOfMime(mimeType: string): MediaKind | undefined {
  const kind = mimeType.split('/', 1)[0]
  return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : undefined
}

const extensionsByKind: Record<MediaKind, string[]> = { image: [], video: [], audio: [] }
for (const [extension, mimeType] of Object.entries(mimeByExtension)) {
  const kind = kindOfMime(mimeType)
  if (kind) extensionsByKind[kind].push(extension)
}
for (const extensions of Object.values(extensionsByKind)) extensions.sort()

export const mediaAccept: Record<MediaKind, string> = {
  image: `image/*,${extensionsByKind.image.map((extension) => `.${extension}`).join(',')}`,
  video: `video/*,${extensionsByKind.video.map((extension) => `.${extension}`).join(',')}`,
  audio: `audio/*,${extensionsByKind.audio.map((extension) => `.${extension}`).join(',')}`,
}

export function mediaMimeType(file: Pick<File, 'name' | 'type'>): string | undefined {
  const declared = file.type.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (kindOfMime(declared)) return declared
  const inferred = mimeByExtension[extensionOf(file.name)]
  if (!inferred) return declared || undefined
  if (!declared || genericTypes.has(declared) || ambiguousTypes.has(declared)) return inferred
  return declared
}

export function mediaKindOf(file: Pick<File, 'name' | 'type'>): MediaKind | undefined {
  const mimeType = mediaMimeType(file)
  return mimeType ? kindOfMime(mimeType) : undefined
}

export function mediaKind(file: File): MediaKind {
  const kind = mediaKindOf(file)
  if (!kind) throw new UiError('production.media.invalidFileType')
  return kind
}

export function normalizeMediaFile(file: File): File {
  const type = mediaMimeType(file)
  if (!type || type === file.type) return file
  return new File([file], file.name, { type, lastModified: file.lastModified })
}
