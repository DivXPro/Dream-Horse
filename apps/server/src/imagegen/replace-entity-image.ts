import { and, eq } from 'drizzle-orm'
import { replaceEntityImageCommand } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { assets } from '../db/schema.js'
import type { EventBus } from '../realtime/event-bus.js'
import type { ObjectStorage } from '../storage/types.js'
import { createEntityImageBindingApplier } from './binding.js'
import { ImageGenError } from './errors.js'

const slots = {
  character_avatar: { entity: 'character', field: 'avatarAssetId' },
  character_styling: { entity: 'character', field: 'lookAsset', lookAssetRole: 'reference' },
  character_three_view: { entity: 'character', field: 'lookAsset', lookAssetRole: 'three_view' },
  set_scout: { entity: 'set', field: 'imageAssetId' },
  set_top_view: { entity: 'set', field: 'topViewAssetId' },
  set_multi_view: { entity: 'set', field: 'multiViewAssetId' },
  prop: { entity: 'prop', field: 'imageAssetId' },
} as const

export async function replaceEntityImage(
  deps: { db: Db; storage: ObjectStorage; events: EventBus; sourceUserId: string }, dramaId: string, body: unknown,
  source: 'replacement' | 'history' = 'replacement',
) {
  const parsed = replaceEntityImageCommand.safeParse(body)
  if (!parsed.success) throw new ImageGenError('INVALID_REQUEST', parsed.error.issues[0]!.message)
  const { entityId, assetId, slot } = parsed.data
  const [asset] = await deps.db.select({ mimeType: assets.mimeType }).from(assets)
    .where(and(eq(assets.id, assetId), eq(assets.dramaId, dramaId)))
  if (!asset?.mimeType.startsWith('image/') || await deps.storage.get(assetId) === null) {
    if (source === 'history') throw new ImageGenError('VERSION_NOT_FOUND', 'Saved image is no longer available.')
    throw new ImageGenError('INVALID_REQUEST', 'Image asset not found in this drama.')
  }

  const applied = await createEntityImageBindingApplier(deps)(dramaId, { ...slots[slot], entityId }, assetId, source)
  if (!applied && source === 'history') throw new ImageGenError('VERSION_NOT_FOUND', 'Image version not found for this slot.')
  if (!applied) throw new ImageGenError('INVALID_REQUEST', `Entity not found: ${entityId}`)
  return { entityId, slot, assetId }
}
