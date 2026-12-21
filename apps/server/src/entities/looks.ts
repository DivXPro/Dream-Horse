import { and, asc, eq, inArray } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import {
  CHARACTER_LOOK_ASSET_ROLES,
  characterLookAssets,
  characterLooks,
} from '../db/schema.js'
import type { CharacterLookAssetRole } from '../db/schema.js'

export const DEFAULT_LOOK_NAME = '默认造型'

export type CharacterLookAssetDto = {
  assetId: string
  role: CharacterLookAssetRole
  sortOrder: number
}

export type CharacterLookDto = {
  id: string
  dramaId: string
  characterId: string
  name: string
  stylingNote: string | null
  isDefault: boolean
  assets: CharacterLookAssetDto[]
  createdAt: number
  updatedAt: number
}

/** Stable look-asset row ids make default-look syncs idempotent. */
export function defaultReferenceAssetRowId(characterId: string): string {
  return `lookasset_ref_${characterId}`
}

export function defaultThreeViewAssetRowId(characterId: string): string {
  return `lookasset_3v_${characterId}`
}

export function defaultLookId(characterId: string): string {
  return `look_default_${characterId}`
}

async function assetsForLooks(db: Db, dramaId: string, lookIds: string[]): Promise<Map<string, CharacterLookAssetDto[]>> {
  const grouped = new Map<string, CharacterLookAssetDto[]>()
  if (lookIds.length === 0) return grouped
  const rows = await db
    .select()
    .from(characterLookAssets)
    .where(and(eq(characterLookAssets.dramaId, dramaId), inArray(characterLookAssets.lookId, lookIds)))
    .orderBy(asc(characterLookAssets.sortOrder), asc(characterLookAssets.createdAt), asc(characterLookAssets.id))
  for (const row of rows) {
    const list = grouped.get(row.lookId) ?? []
    list.push({ assetId: row.assetId, role: row.role, sortOrder: row.sortOrder })
    grouped.set(row.lookId, list)
  }
  return grouped
}

function toLookDto(
  row: typeof characterLooks.$inferSelect,
  assets: CharacterLookAssetDto[],
): CharacterLookDto {
  return {
    id: row.id,
    dramaId: row.dramaId,
    characterId: row.characterId,
    name: row.name,
    stylingNote: row.stylingNote ?? null,
    isDefault: row.isDefault,
    assets,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export async function listCharacterLooks(
  db: Db,
  dramaId: string,
  characterId: string,
): Promise<CharacterLookDto[]> {
  const rows = await db
    .select()
    .from(characterLooks)
    .where(and(eq(characterLooks.dramaId, dramaId), eq(characterLooks.characterId, characterId)))
    .orderBy(asc(characterLooks.createdAt))
  const assets = await assetsForLooks(db, dramaId, rows.map((row) => row.id))
  return rows.map((row) => toLookDto(row, assets.get(row.id) ?? []))
}

/** Bulk-read default looks; character list endpoints stay N+1-free. */
export async function readDefaultLooks(
  db: Db,
  dramaId: string,
  characterIds: string[],
): Promise<Map<string, CharacterLookDto>> {
  const result = new Map<string, CharacterLookDto>()
  if (characterIds.length === 0) return result
  const rows = await db
    .select()
    .from(characterLooks)
    .where(
      and(
        eq(characterLooks.dramaId, dramaId),
        eq(characterLooks.isDefault, true),
        inArray(characterLooks.characterId, characterIds),
      ),
    )
  const assets = await assetsForLooks(db, dramaId, rows.map((row) => row.id))
  for (const row of rows) result.set(row.characterId, toLookDto(row, assets.get(row.id) ?? []))
  return result
}

export async function readDefaultLook(
  db: Db,
  dramaId: string,
  characterId: string,
): Promise<CharacterLookDto | undefined> {
  return (await readDefaultLooks(db, dramaId, [characterId])).get(characterId)
}

/**
 * Update the displayed image for each role. Normal saves preserve additional
 * images; clearing a role removes every image that could become its cover.
 */
export async function syncDefaultLook(
  db: Db,
  input: {
    dramaId: string
    characterId: string
    stylingNote: string | null
    referenceAssetId: string | null
    threeViewAssetId: string | null
    createdAt: number
  },
): Promise<void> {
  const now = Date.now()
  const currentDefault = (
    await db
      .select()
      .from(characterLooks)
      .where(
        and(
          eq(characterLooks.dramaId, input.dramaId),
          eq(characterLooks.characterId, input.characterId),
          eq(characterLooks.isDefault, true),
        ),
      )
  )[0]
  // The data layer can make any look the default. Keep syncing that look
  // instead of inserting a second default row (which the partial unique index
  // correctly rejects).
  const id = currentDefault?.id ?? defaultLookId(input.characterId)
  const prior = (
    await db
      .select()
      .from(characterLooks)
      .where(and(eq(characterLooks.id, id), eq(characterLooks.dramaId, input.dramaId)))
  )[0]
  const values = {
    id,
    dramaId: input.dramaId,
    characterId: input.characterId,
    name: DEFAULT_LOOK_NAME,
    stylingNote: input.stylingNote,
    isDefault: true,
    createdAt: prior?.createdAt ?? input.createdAt,
    updatedAt: now,
  }
  if (!prior) {
    await db
      .update(characterLooks)
      .set({ isDefault: false, updatedAt: now })
      .where(
        and(
          eq(characterLooks.dramaId, input.dramaId),
          eq(characterLooks.characterId, input.characterId),
          eq(characterLooks.isDefault, true),
        ),
      )
  }
  if (prior) {
    await db
      .update(characterLooks)
      .set(values)
      .where(and(eq(characterLooks.id, id), eq(characterLooks.dramaId, input.dramaId)))
  } else {
    await db.insert(characterLooks).values(values)
  }

  const syncAsset = async (assetId: string | null, role: CharacterLookAssetRole, sortOrder: number) => {
    const where = and(
      eq(characterLookAssets.dramaId, input.dramaId),
      eq(characterLookAssets.lookId, id),
      eq(characterLookAssets.role, role),
    )
    if (assetId === null) {
      await db.delete(characterLookAssets).where(where)
      return
    }
    const [current] = await db.select().from(characterLookAssets).where(where)
      .orderBy(asc(characterLookAssets.sortOrder), asc(characterLookAssets.createdAt), asc(characterLookAssets.id)).limit(1)
    if (current) {
      if (current.assetId === assetId) return
      const currentRow = and(where, eq(characterLookAssets.id, current.id))
      await db.update(characterLookAssets).set({ assetId }).where(currentRow)
    } else {
      await db.insert(characterLookAssets).values({
        id: `lookasset:card:${role}:${id}`, dramaId: input.dramaId, lookId: id,
        assetId, role, sortOrder, createdAt: now,
      }).onConflictDoUpdate({ target: characterLookAssets.id, set: { assetId } })
    }
  }

  await syncAsset(input.referenceAssetId, 'reference', 0)
  await syncAsset(input.threeViewAssetId, 'three_view', 1)
}

export function isLookAssetRole(value: unknown): value is CharacterLookAssetRole {
  return typeof value === 'string' && (CHARACTER_LOOK_ASSET_ROLES as readonly string[]).includes(value)
}
