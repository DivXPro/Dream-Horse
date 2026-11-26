import { composePromptLanguage } from '@dreamloom/script-core'
import type { AssetStore, DramaContentLanguage } from '@dreamloom/script-core'
import { getI18n, SUPPORTED_LOCALES } from '../i18n/index.js'
import type { CreateImageJobBody } from '../imagegen/api.js'

export const ART_STYLE_PRESETS = [
  'realist',
  'fresh',
  'retro',
  'medieval',
  'candlelight',
  'symmetry',
  'hongkong',
  'noir',
  'coldthriller',
  'cyberpunk',
  'mingperiod',
  'wasteland',
  'anime2d',
  'uscomic',
  'tang3d',
] as const

type ArtStylePreset = (typeof ART_STYLE_PRESETS)[number]

/** Saved rolls store a localized name, which can predate a UI language change. */
export function artStylePreset(artStyle: string | undefined): ArtStylePreset | undefined {
  if (!artStyle) return undefined
  const i18n = getI18n()
  return ART_STYLE_PRESETS.find((id) => SUPPORTED_LOCALES.some((locale) =>
    i18n.getResource(locale, 'translation', `production.shootSettings.styles.${id}.name`) === artStyle,
  ))
}

export function artStyleImageUrl(id: ArtStylePreset): string {
  return `${import.meta.env.BASE_URL}production/styles/${id}.webp`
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
const styleUploads = new WeakMap<AssetStore, Map<ArtStylePreset, Promise<string>>>()

export function uploadStyleReference(assetStore: AssetStore, id: ArtStylePreset): Promise<string> {
  let uploads = styleUploads.get(assetStore)
  if (uploads === undefined) {
    uploads = new Map()
    styleUploads.set(assetStore, uploads)
  }
  const cached = uploads.get(id)
  if (cached) return cached
  const pending = fetch(artStyleImageUrl(id)).then(async (response) => {
    if (!response.ok) throw new Error(`Style reference image: HTTP ${response.status}`)
    const image = new Blob([await response.arrayBuffer()], { type: 'image/webp' })
    const { assetId } = await assetStore.upload(image, 'production_style_reference')
    return assetId
  }).catch((error: unknown) => {
    uploads.delete(id)
    throw error
  })
  uploads.set(id, pending)
  return pending
}

export function prepareStyleImageJob(
  assetStore: AssetStore,
  id: ArtStylePreset | undefined,
  language: DramaContentLanguage | undefined,
) {
  if (!id) return undefined
  return async (body: CreateImageJobBody): Promise<CreateImageJobBody> => {
    const assetId = await uploadStyleReference(assetStore, id)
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
