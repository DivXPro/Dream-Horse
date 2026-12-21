import type { FastifyInstance } from 'fastify'
import { deleteReleasedObject } from './assets.js'
import { releaseAssetRows, type AssetCandidate } from './reap.js'

export async function cleanupMediaAssets(app: FastifyInstance, userId: string, candidates: AssetCandidate[]) {
  const selected = new Map(candidates.map((asset) => [asset.assetId, asset]))
  const result = { deleted: 0, retained: selected.size, failed: 0 }
  const { removed, error } = await releaseAssetRows(app.db, selected, userId)
  if (error) app.log.warn({ err: error }, 'Media reference check interrupted, keeping unchecked files')
  const changed = new Set<string>()
  for (const { assetId, dramaId } of removed) {
    changed.add(dramaId)
    try {
      if (await deleteReleasedObject(app.db, app.storage, assetId) && selected.has(assetId)) {
        result.retained--
        result.deleted++
      }
    } catch (error) {
      if (selected.has(assetId)) result.retained--
      result.failed++
      app.log.warn({ err: error, assetId }, 'Media file deletion failed')
    }
  }
  for (const dramaId of changed) {
    app.events.publish({ type: 'entities.changed', dramaId, kinds: ['assets'], sourceUserId: userId })
  }
  return result
}
