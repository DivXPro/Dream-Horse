import { and, eq, notInArray, notExists, or } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { assets, characterLookAssets, characters, entityImageVersions, mediaEntryAssets, sets, props } from '../db/schema.js'
import type { AssetType } from './assets.js'
import type { ObjectStorage } from './types.js'

// The drama document and production jobs hold references outside the entity tables.
const documentAssetTypes: AssetType[] = ['storyboard_shot', 'production_shot', 'production_image', 'production_video']
const protectedTypes: AssetType[] = [...documentAssetTypes, 'production_style_reference']

export function assetRetentionMessage(type: AssetType): string {
  if (type === 'production_style_reference') return 'style references are reused by production jobs'
  if (documentAssetTypes.includes(type)) return 'production and storyboard assets are owned by the drama document and cannot be deleted here'
  return 'asset is still referenced by a character, set, prop or media library entry'
}

/**
 * Asset IDs are global. Include references from any drama and guard the
 * deletion itself so a concurrent write cannot lose its saved image.
 */
export async function deleteUnreferencedAsset(db: Db, assetId: string, dramaId?: string): Promise<boolean> {
  const deleted = await db.delete(assets).where(and(
    eq(assets.id, assetId), dramaId === undefined ? undefined : eq(assets.dramaId, dramaId),
    notInArray(assets.type, protectedTypes),
    notExists(db.select({ id: characters.id }).from(characters).where(eq(characters.avatarAssetId, assetId))),
    notExists(db.select({ id: sets.id }).from(sets).where(or(
      eq(sets.imageAssetId, assetId), eq(sets.topViewAssetId, assetId), eq(sets.multiViewAssetId, assetId),
    ))),
    notExists(db.select({ id: props.id }).from(props).where(eq(props.imageAssetId, assetId))),
    notExists(db.select({ id: characterLookAssets.id }).from(characterLookAssets).where(eq(characterLookAssets.assetId, assetId))),
    notExists(db.select({ id: entityImageVersions.assetId }).from(entityImageVersions).where(eq(entityImageVersions.assetId, assetId))),
    notExists(db.select({ id: mediaEntryAssets.assetId }).from(mediaEntryAssets).where(eq(mediaEntryAssets.assetId, assetId))),
  )).returning({ id: assets.id })
  return deleted.length > 0
}

/**
 * Reap an asset once nothing references it. Returns a no-op for null ids and
 * for ids that were never uploaded (no `assets` row) — entity tests PUT
 * characters with placeholder asset ids that must not 500. Storage deletion
 * is best-effort: swallowing it keeps a failed blob cleanup from turning an
 * otherwise-successful entity write into a 5xx (the client's write-through
 * store would then roll back its cache while the row has already changed).
 */
export function createAssetReaper(db: Db, storage: ObjectStorage) {
  return async function reapAssetIfOrphan(assetId: string | null | undefined): Promise<void> {
    if (!assetId || !await deleteUnreferencedAsset(db, assetId)) return
    try {
      await storage.delete(assetId)
    } catch {
      // Leftover blob is unreachable via the API — GET/DELETE key off the row.
    }
  }
}
