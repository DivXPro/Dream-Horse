import { and, eq, isNull, like, notInArray, notExists, or } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { assets, characterLookAssets, characters, entityImageVersions, imageGenJobs, mediaEntryAssets, sets, props, videoGenJobs } from '../db/schema.js'
import { videoPreviewFrameAssetId, type AssetType } from './assets.js'
import type { ObjectStorage } from './types.js'
import { MAX_PREVIEW_FRAMES, previewFramePositions } from '../videogen/frames.js'

// The drama document and production jobs hold references outside the entity tables.
const documentAssetTypes: AssetType[] = ['storyboard_shot', 'production_shot', 'production_image', 'production_video']
const protectedTypes: AssetType[] = [...documentAssetTypes, 'production_style_reference']

export function assetRetentionMessage(type: AssetType): string {
  if (type === 'production_style_reference') return 'style references are reused by production jobs'
  if (documentAssetTypes.includes(type)) return 'production and storyboard assets are owned by the drama document and cannot be deleted here'
  if (type === 'video_preview_frame') return 'preview frame is still in use by its source video or another reference'
  if (type === 'shot_video' || type === 'video_last_frame') return 'asset is still referenced by a generation job or another asset reference'
  return 'asset is still referenced by a character, set, prop or media library entry'
}

/**
 * Asset IDs are global. Include references from any drama and guard the
 * deletion itself so a concurrent write cannot lose its saved image.
 */
export async function deleteUnreferencedAsset(db: Db, assetId: string, dramaId: string): Promise<AssetType | undefined> {
  const jsonReference = `%${JSON.stringify(assetId)}%`
  const deleted = await db.delete(assets).where(and(
    eq(assets.id, assetId),
    eq(assets.dramaId, dramaId),
    notInArray(assets.type, protectedTypes),
    isNull(assets.sourceVideoAssetId),
    or(
      notInArray(assets.type, ['shot_video', 'video_last_frame', 'video_preview_frame']),
      and(
        notExists(db.select({ id: videoGenJobs.id }).from(videoGenJobs).where(or(
          eq(videoGenJobs.lastFrameAssetId, assetId),
          like(videoGenJobs.assetIdsJson, jsonReference),
          like(videoGenJobs.requestJson, jsonReference),
        ))),
        notExists(db.select({ id: imageGenJobs.id }).from(imageGenJobs).where(
          like(imageGenJobs.requestJson, jsonReference),
        )),
      ),
    ),
    notExists(db.select({ id: characters.id }).from(characters).where(eq(characters.avatarAssetId, assetId))),
    notExists(db.select({ id: sets.id }).from(sets).where(or(
      eq(sets.imageAssetId, assetId), eq(sets.topViewAssetId, assetId), eq(sets.multiViewAssetId, assetId),
    ))),
    notExists(db.select({ id: props.id }).from(props).where(eq(props.imageAssetId, assetId))),
    notExists(db.select({ id: characterLookAssets.id }).from(characterLookAssets).where(eq(characterLookAssets.assetId, assetId))),
    notExists(db.select({ id: entityImageVersions.assetId }).from(entityImageVersions).where(eq(entityImageVersions.assetId, assetId))),
    notExists(db.select({ id: mediaEntryAssets.assetId }).from(mediaEntryAssets).where(eq(mediaEntryAssets.assetId, assetId))),
  )).returning({ type: assets.type })
  return deleted[0]?.type
}

const previewPositions = new Set(
  Array.from({ length: MAX_PREVIEW_FRAMES }, (_, index) => previewFramePositions(index + 1)).flat(),
)

export async function deleteAssetObjects(
  db: Db, storage: ObjectStorage, assetId: string, dramaId: string, type: AssetType,
) {
  const ids = [assetId]
  if (type === 'shot_video' || type === 'production_video') {
    for (const position of previewPositions) {
      const frameId = videoPreviewFrameAssetId(assetId, position)
      if (await deleteUnreferencedAsset(db, frameId, dramaId)) ids.push(frameId)
    }
  }
  const results = await Promise.allSettled(ids.map((id) => storage.delete(id)))
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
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
  return async function reapAssetIfOrphan(assetId: string | null | undefined, dramaId: string): Promise<void> {
    if (!assetId) return
    const type = await deleteUnreferencedAsset(db, assetId, dramaId)
    if (!type) return
    try {
      await deleteAssetObjects(db, storage, assetId, dramaId, type)
    } catch {
      // Leftover blob is unreachable via the API — GET/DELETE key off the row.
    }
  }
}
