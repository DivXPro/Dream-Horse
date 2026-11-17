import { and, count, eq, notInArray, or } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { assets, characterLookAssets, characters, locations, props } from '../db/schema.js'
import { characterLooks } from '../db/schema.js'
import type { ObjectStorage } from './types.js'

/**
 * Whether any character/location/prop still references `assetId`. Checks are
 * global (not drama-scoped) because asset ids are unique across the app —
 * a cross-drama reference is still a live reference we must respect.
 */
export async function assetIsReferenced(db: Db, assetId: string): Promise<boolean> {
  const migratedCharacterIds = (
    await db.selectDistinct({ characterId: characterLooks.characterId }).from(characterLooks)
  ).map((row) => row.characterId)
  // Once a character has looks, its legacy styling columns are read-only
  // history and must not keep replaced assets alive.
  const characterHits = await db
    .select({ n: count() })
    .from(characters)
    .where(
      or(
        eq(characters.avatarAssetId, assetId),
        migratedCharacterIds.length > 0
          ? and(
              notInArray(characters.id, migratedCharacterIds),
              or(
                eq(characters.stylingAssetId, assetId),
                eq(characters.stylingThreeViewAssetId, assetId),
              ),
            )
          : or(
              eq(characters.stylingAssetId, assetId),
              eq(characters.stylingThreeViewAssetId, assetId),
            ),
      ),
    )
  const locationHits = await db
    .select({ n: count() })
    .from(locations)
    .where(
      or(
        eq(locations.imageAssetId, assetId),
        eq(locations.topViewAssetId, assetId),
        eq(locations.multiViewAssetId, assetId),
      ),
    )
  const propHits = await db
    .select({ n: count() })
    .from(props)
    .where(eq(props.imageAssetId, assetId))
  const lookHits = await db
    .select({ n: count() })
    .from(characterLookAssets)
    .where(eq(characterLookAssets.assetId, assetId))
  return (
    (characterHits[0]?.n ?? 0) +
    (locationHits[0]?.n ?? 0) +
    (propHits[0]?.n ?? 0) +
    (lookHits[0]?.n ?? 0)
  ) > 0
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
    if (!assetId) return
    const rows = await db.select({ id: assets.id }).from(assets).where(eq(assets.id, assetId))
    if (rows.length === 0) return
    if (await assetIsReferenced(db, assetId)) return
    await db.delete(assets).where(and(eq(assets.id, assetId)))
    try {
      await storage.delete(assetId)
    } catch {
      // Leftover blob is unreachable via the API — GET/DELETE key off the row.
    }
  }
}
