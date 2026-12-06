import { z } from 'zod'
import { DRAMA_CONTENT_LANGUAGES } from './language.js'
import type { Set as DramaSet } from './schema.js'

export const setImageKinds = ['scout', 'top_view', 'multi_view'] as const
export type SetImageKind = (typeof setImageKinds)[number]

export const setImageFields = {
  scout: 'imageAssetId', top_view: 'topViewAssetId', multi_view: 'multiViewAssetId',
} as const

type SetImageSources = {
  imageAssetId?: string | null | undefined
  topViewAssetId?: string | null | undefined
}

/** A multi-view may have been uploaded independently, before a top view existed. */
export function setImageSourceChanges(previous: SetImageSources | undefined, next: SetImageSources) {
  return {
    mainChanged: previous !== undefined && (previous.imageAssetId ?? null) !== (next.imageAssetId ?? null),
    topReplaced: previous?.topViewAssetId != null && next.topViewAssetId != null
      && previous.topViewAssetId !== next.topViewAssetId,
  }
}

export function applySetImageReplacement(set: DramaSet, kind: SetImageKind, assetId: string): DramaSet {
  const field = setImageFields[kind]
  if (set[field] === assetId) return set
  const next = { ...set, [field]: assetId }
  const { mainChanged, topReplaced } = setImageSourceChanges(set, next)
  if (mainChanged) delete next.topViewAssetId
  if (mainChanged || topReplaced) delete next.multiViewAssetId
  return next
}

const id = z.string().min(1).max(100)
const dimensions = z.number().int().min(256).max(4096)

export const imageGenerationDescriptionMaxLength = 3000

export const entityImageGenerationFields = {
  description: z.string().trim().max(imageGenerationDescriptionMaxLength).optional(),
  referenceAssetIds: z.array(id).max(32).optional(),
}

export const entityImageJobCommand = z.object({
  ...entityImageGenerationFields,
  entityId: id,
  kind: z.enum([...setImageKinds, 'prop', 'avatar']),
  contentLanguage: z.enum(DRAMA_CONTENT_LANGUAGES).optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  width: dimensions.optional(),
  height: dimensions.optional(),
  topViewJobId: id.optional(),
}).strict()
export type EntityImageJobCommand = z.infer<typeof entityImageJobCommand>

export const replaceEntityImageCommand = z.object({
  entityId: id,
  slot: z.enum([
    'character_avatar', 'character_styling', 'character_three_view',
    'set_scout', 'set_top_view', 'set_multi_view', 'prop',
  ]),
  assetId: id,
}).strict()
export type ReplaceEntityImageCommand = z.infer<typeof replaceEntityImageCommand>
