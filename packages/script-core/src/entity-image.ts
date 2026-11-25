import { z } from 'zod'
import { DRAMA_CONTENT_LANGUAGES } from './language.js'

export const setImageKinds = ['scout', 'top_view', 'multi_view'] as const
export type SetImageKind = (typeof setImageKinds)[number]

const id = z.string().min(1).max(100)
const dimensions = z.number().int().min(256).max(4096)

export const entityImageJobCommand = z.object({
  entityId: id,
  kind: z.enum([...setImageKinds, 'prop']),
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
