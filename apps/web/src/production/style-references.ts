import { composePromptLanguage } from '@dreamloom/script-core'
import type { AssetStore, DramaContentLanguage } from '@dreamloom/script-core'
import type { CreateImageJobBody } from '../imagegen/api.js'

export function artStyleImageUrl(reference: string | null | undefined): string | undefined {
  if (!reference) return undefined
  return /^(?:https:|data:)/.test(reference) ? reference : `${import.meta.env.BASE_URL}${reference}`
}

export function artStyleReferenceMimeType(reference: string): string | undefined {
  if (reference.startsWith('data:')) return reference.slice(5, reference.indexOf(';'))
  const extension = /\.(webp|png|jpe?g)(?:[?#]|$)/i.exec(reference)?.[1]?.toLowerCase()
  return extension && `image/${extension === 'jpg' ? 'jpeg' : extension}`
}

const styleReferenceDescriptions = {
  'zh-CN': '风格参考图，仅参考色彩、光线、质感与表现手法，人物、场景和构图按本次要求。',
  en: 'Style reference for color, light and texture. Use the brief for subjects, setting and framing.',
  ja: '色彩、照明、質感のスタイル参考画像。人物、場所、構図は今回の指示に従う。',
  ru: 'Референс стиля для цвета, света и фактуры. Персонажи, место и композиция по заданию.',
  ko: '색감, 조명, 질감의 스타일 참고 이미지. 인물, 장소, 구도는 이번 지시를 따른다.',
} satisfies Record<ReturnType<typeof composePromptLanguage>, string>

export function styleReferenceDescription(language: DramaContentLanguage | undefined): string {
  return styleReferenceDescriptions[composePromptLanguage(language)]
}

// Each store belongs to one drama. Share the upload between preflight and batch image requests.
const styleUploads = new WeakMap<AssetStore, Map<string, Promise<string>>>()

export function uploadStyleReference(assetStore: AssetStore, reference: string): Promise<string> {
  let uploads = styleUploads.get(assetStore)
  if (uploads === undefined) {
    uploads = new Map()
    styleUploads.set(assetStore, uploads)
  }
  const cached = uploads.get(reference)
  if (cached) return cached
  const pending = fetch(artStyleImageUrl(reference)!).then(async (response) => {
    if (!response.ok) throw new Error(`Style reference image: HTTP ${response.status}`)
    const type = artStyleReferenceMimeType(reference) ?? response.headers.get('content-type')?.split(';')[0]
    if (!type || !['image/png', 'image/jpeg', 'image/webp'].includes(type)) {
      throw new Error('Style reference image must be a PNG, JPEG or WebP')
    }
    const image = new Blob([await response.arrayBuffer()], { type })
    const { assetId } = await assetStore.upload(image, 'production_style_reference')
    return assetId
  }).catch((error: unknown) => {
    uploads.delete(reference)
    throw error
  })
  uploads.set(reference, pending)
  return pending
}

export function prepareStyleImageJob(
  assetStore: AssetStore,
  reference: string | null | undefined,
  language: DramaContentLanguage | undefined,
) {
  if (!reference) return undefined
  return async (body: CreateImageJobBody): Promise<CreateImageJobBody> => {
    const assetId = await uploadStyleReference(assetStore, reference)
    const referenceAssetIds = body.referenceAssetIds ?? []
    const labels = body.brief?.references ?? []
    return {
      ...body,
      mode: 'image_to_image',
      referenceAssetIds: [assetId, ...referenceAssetIds.filter((id) => id !== assetId)],
      brief: {
        ...body.brief,
        references: [styleReferenceDescription(language), ...labels.filter((_, index) => referenceAssetIds[index] !== assetId)],
      },
    }
  }
}
