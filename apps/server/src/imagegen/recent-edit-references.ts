import { and, desc, eq, inArray, like } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { assets, imageGenJobs } from '../db/schema.js'

const MAX_RECENT_EDIT_JOBS = 50
const MAX_EXTRA_REFERENCES_PER_JOB = 16
const MAX_RECENT_REFERENCES = 20

export async function listRecentImageEditReferences(db: Db, dramaId: string, userId: string): Promise<{ assetId: string }[]> {
  const jobs = await db.select({ request: imageGenJobs.requestJson }).from(imageGenJobs)
    .where(and(
      eq(imageGenJobs.dramaId, dramaId),
      eq(imageGenJobs.editReferenceUserId, userId),
      eq(imageGenJobs.status, 'succeeded'),
    ))
    .orderBy(desc(imageGenJobs.updatedAt), desc(imageGenJobs.id))
    .limit(MAX_RECENT_EDIT_JOBS)

  const candidates = new Set<string>()
  for (const { request } of jobs) {
    const persisted = request as { mode?: unknown; referenceAssetIds?: unknown } | null
    if (persisted?.mode !== 'edit' || !Array.isArray(persisted.referenceAssetIds)) continue
    for (const id of persisted.referenceAssetIds.slice(1, MAX_EXTRA_REFERENCES_PER_JOB + 1)) {
      if (typeof id === 'string' && id.trim()) candidates.add(id)
    }
  }
  if (candidates.size === 0) return []

  const rows = await db.select({ id: assets.id }).from(assets).where(and(
    eq(assets.dramaId, dramaId),
    like(assets.mimeType, 'image/_%'),
    inArray(assets.id, [...candidates]),
  ))
  const existing = new Set(rows.map(({ id }) => id))
  return [...candidates].filter((id) => existing.has(id)).slice(0, MAX_RECENT_REFERENCES)
    .map((assetId) => ({ assetId }))
}
