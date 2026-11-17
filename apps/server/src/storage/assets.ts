import { imageSize } from 'image-size'
import { createId } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { assets } from '../db/schema.js'
import type { ObjectStorage } from './types.js'

export const ASSET_TYPES = ['character_avatar', 'character_styling', 'location_image', 'prop_image', 'storyboard_shot', 'production_shot', 'production_image', 'shot_video', 'video_last_frame', 'reference_audio'] as const
export type AssetType = (typeof ASSET_TYPES)[number]
/** Seedance 2.5 accepts up to 15 MB per reference audio. */
export const REFERENCE_AUDIO_MAX_BYTES = 15 * 1024 * 1024

export function isAssetType(value: unknown): value is AssetType {
  return typeof value === 'string' && (ASSET_TYPES as readonly string[]).includes(value)
}

/**
 * Store one image under a fresh asset id and record its row. The object key is
 * the asset id itself. Shared by the upload route and the image-generation
 * finalizer so both paths mine dimensions and write row+object identically.
 */
export async function storeAsset(
  deps: { db: Db; storage: ObjectStorage },
  input: { dramaId: string; type: AssetType; buffer: Buffer; mimeType: string },
): Promise<{ assetId: string; width: number | null; height: number | null }> {
  const { db, storage } = deps
  const { dramaId, type, buffer, mimeType } = input

  let width: number | null = null
  let height: number | null = null
  try {
    const size = imageSize(new Uint8Array(buffer))
    width = size.width ?? null
    height = size.height ?? null
  } catch {
    // Not a decodable image; store without dimensions.
  }

  const assetId = createId('asset')
  await storage.put(assetId, buffer, mimeType)
  await db.insert(assets).values({
    id: assetId,
    dramaId,
    type,
    mimeType,
    width,
    height,
    createdAt: Date.now(),
  })
  return { assetId, width, height }
}
