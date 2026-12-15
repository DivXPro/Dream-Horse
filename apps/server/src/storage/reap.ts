import { and, eq, exists, inArray, isNull, like, notInArray, notExists, or } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import {
  agentMessages, assets, characterLookAssets, characters, dramaMembers, entityImageVersions, imageGenJobs,
  localPreferences, mediaEntryAssets, props, scriptEditEvent, sets, videoGenJobs, videoProviderResources,
} from '../db/schema.js'
import { deleteReleasedObject, type AssetType } from './assets.js'
import type { ObjectStorage } from './types.js'
import { withDocumentReferences } from './asset-references.js'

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
async function deleteAssetRow(db: Db, assetId: string, dramaId: string, libraryUserId: string | null) {
  const jsonReference = `%${JSON.stringify(assetId)}%`
  const scopedReference = `%"drama-asset:${encodeURIComponent(dramaId)}/${encodeURIComponent(assetId)}"%`
  const deleted = await db.delete(assets).where(and(
    eq(assets.id, assetId),
    eq(assets.dramaId, dramaId),
    isNull(assets.sourceVideoAssetId),
    libraryUserId === null
      ? notInArray(assets.type, protectedTypes)
      : exists(db.select({ id: dramaMembers.dramaId }).from(dramaMembers).where(and(
        eq(dramaMembers.dramaId, dramaId), eq(dramaMembers.userId, libraryUserId),
        inArray(dramaMembers.role, ['owner', 'editor']),
      ))),
    notExists(db.select({ id: videoGenJobs.id }).from(videoGenJobs).where(or(
      eq(videoGenJobs.lastFrameAssetId, assetId),
      like(videoGenJobs.assetIdsJson, jsonReference),
      like(videoGenJobs.requestJson, jsonReference),
      like(videoGenJobs.subjectBindingsJson, jsonReference),
    ))),
    notExists(db.select({ id: imageGenJobs.id }).from(imageGenJobs).where(or(
      like(imageGenJobs.assetIdsJson, jsonReference),
      like(imageGenJobs.requestJson, jsonReference),
    ))),
    notExists(db.select({ id: videoProviderResources.id }).from(videoProviderResources).where(or(
      eq(videoProviderResources.sampleAssetId, assetId),
      like(videoProviderResources.sourceAssetIdsJson, jsonReference),
    ))),
    notExists(db.select({ id: agentMessages.id }).from(agentMessages).where(or(
      like(agentMessages.partsJson, jsonReference), like(agentMessages.metadataJson, jsonReference),
      like(agentMessages.partsJson, scopedReference), like(agentMessages.metadataJson, scopedReference),
      like(agentMessages.partsJson, `%/assets/${encodeURIComponent(assetId)}"%`),
    ))),
    notExists(db.select({ id: scriptEditEvent.id }).from(scriptEditEvent).where(or(
      like(scriptEditEvent.beforeJson, jsonReference), like(scriptEditEvent.afterJson, jsonReference),
      like(scriptEditEvent.beforeJson, scopedReference), like(scriptEditEvent.afterJson, scopedReference),
    ))),
    notExists(db.select({ key: localPreferences.key }).from(localPreferences).where(or(
      like(localPreferences.value, jsonReference), like(localPreferences.value, scopedReference),
    ))),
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

export type AssetCandidate = { assetId: string; dramaId: string }

export async function releaseAssetRows(db: Db, selected: ReadonlyMap<string, AssetCandidate>, libraryUserId: string | null) {
  const removed: AssetCandidate[] = []
  if (!selected.size) return { removed }
  const pending = new Map(selected)
  const ids = [...selected.keys()]
  for (let start = 0; start < ids.length; start += 500) {
    const frames = await db.select({ assetId: assets.id, dramaId: assets.dramaId }).from(assets).where(and(
      eq(assets.type, 'video_preview_frame'), inArray(assets.sourceVideoAssetId, ids.slice(start, start + 500)),
    ))
    // ON DELETE SET NULL releases frames only after their source video is removed.
    for (const frame of frames) {
      pending.delete(frame.assetId)
      pending.set(frame.assetId, frame)
    }
  }
  const error = await withDocumentReferences(db, async (references) => {
    for (const asset of pending.values()) {
      const { assetId, dramaId } = asset
      if (references.has(assetId)) continue
      if (await deleteAssetRow(db, assetId, dramaId, libraryUserId)) removed.push(asset)
    }
  }).catch((cause: unknown) => cause)
  return { removed, error }
}

export async function deleteUnreferencedAsset(db: Db, storage: ObjectStorage, assetId: string, dramaId: string) {
  const { removed, error } = await releaseAssetRows(db, new Map([[assetId, { assetId, dramaId }]]), null)
  const results = await Promise.allSettled(removed.map((row) => deleteReleasedObject(db, storage, row.assetId)))
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
  if (error) throw error
  return removed.some((row) => row.assetId === assetId)
}

export function createAssetReaper(db: Db, storage: ObjectStorage) {
  return async function reapAssetIfOrphan(assetId: string | null | undefined, dramaId: string): Promise<void> {
    if (!assetId) return
    // Entity writes have already committed. Cleanup failure must not roll back the client's cache.
    await deleteUnreferencedAsset(db, storage, assetId, dramaId).catch(() => undefined)
  }
}
