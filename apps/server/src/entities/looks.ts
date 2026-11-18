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

/** Legacy character columns map to stable look-asset rows so sync is idempotent. */
export function legacyReferenceAssetRowId(characterId: string): string {
  return `lookasset_ref_${characterId}`
}

export function legacyThreeViewAssetRowId(characterId: string): string {
  return `lookasset_3v_${characterId}`
}

export function defaultLookId(characterId: string): string {
  return `look_default_${characterId}`
}

async function assetsForLooks(db: Db, lookIds: string[]): Promise<Map<string, CharacterLookAssetDto[]>> {
  const grouped = new Map<string, CharacterLookAssetDto[]>()
  if (lookIds.length === 0) return grouped
  const rows = await db
    .select()
    .from(characterLookAssets)
    .where(inArray(characterLookAssets.lookId, lookIds))
    .orderBy(asc(characterLookAssets.sortOrder), asc(characterLookAssets.createdAt))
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
  const assets = await assetsForLooks(db, rows.map((row) => row.id))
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
  const assets = await assetsForLooks(db, rows.map((row) => row.id))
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
 * Create/refresh a character's default look. Only the legacy-mapped rows are
 * touched, so explicitly-added frontal/multi-reference assets survive normal
 * character saves.
 */
export async function syncDefaultLook(
  db: Db,
  input: {
    dramaId: string
    characterId: string
    stylingNote: string | null
    stylingAssetId: string | null
    stylingThreeViewAssetId: string | null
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
    name: currentDefault?.name ?? DEFAULT_LOOK_NAME,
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

  const syncAsset = async (
    rowId: string,
    assetId: string | null,
    role: CharacterLookAssetRole,
    sortOrder: number,
  ) => {
    if (assetId === null) {
      await db
        .delete(characterLookAssets)
        .where(and(eq(characterLookAssets.id, rowId), eq(characterLookAssets.dramaId, input.dramaId)))
      return
    }
    const priorAsset = (
      await db
        .select()
        .from(characterLookAssets)
        .where(and(eq(characterLookAssets.id, rowId), eq(characterLookAssets.dramaId, input.dramaId)))
    )[0]
    const assetValues = {
      id: rowId,
      dramaId: input.dramaId,
      lookId: id,
      assetId,
      role,
      sortOrder,
      createdAt: priorAsset?.createdAt ?? now,
    }
    if (priorAsset) {
      await db
        .update(characterLookAssets)
        .set(assetValues)
        .where(and(eq(characterLookAssets.id, rowId), eq(characterLookAssets.dramaId, input.dramaId)))
    } else {
      await db.insert(characterLookAssets).values(assetValues)
    }
  }

  await syncAsset(legacyReferenceAssetRowId(input.characterId), input.stylingAssetId, 'reference', 0)
  await syncAsset(legacyThreeViewAssetRowId(input.characterId), input.stylingThreeViewAssetId, 'three_view', 1)
}

export function isLookAssetRole(value: unknown): value is CharacterLookAssetRole {
  return typeof value === 'string' && (CHARACTER_LOOK_ASSET_ROLES as readonly string[]).includes(value)
}
