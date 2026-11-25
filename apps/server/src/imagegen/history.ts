import type { ReplaceEntityImageCommand } from '@dreamloom/script-core'
import { and, desc, eq, inArray, like, notExists } from 'drizzle-orm'
import { writeDbBatch } from '../db/index.js'
import type { Db } from '../db/index.js'
import { assets, characters, entityImageVersions, props, sets } from '../db/schema.js'

type ImageSlot = ReplaceEntityImageCommand['slot']
type EntityKind = 'character' | 'set' | 'prop'
type VersionInput = { slot: ImageSlot; assetId: string | null | undefined }

const entities = {
  character: { table: characters, slots: ['character_avatar', 'character_styling', 'character_three_view'] },
  set: { table: sets, slots: ['set_scout', 'set_top_view', 'set_multi_view'] },
  prop: { table: props, slots: ['prop'] },
} satisfies Record<EntityKind, { table: typeof characters | typeof sets | typeof props; slots: ImageSlot[] }>

export async function recordEntityImageVersions(
  db: Db, dramaId: string, userId: string, entityId: string, versions: readonly VersionInput[],
): Promise<void> {
  for (const { table, slots } of Object.values(entities)) {
    for (const slot of slots) {
      const ids = versions.flatMap((version) => version.slot === slot && version.assetId ? [version.assetId] : [])
      // Insert displaced, newly applied, then alternate images in caller order.
      // Existing membership keeps its original sequence, including on restore.
      for (const assetId of new Set(ids)) {
        const savedImage = db.select({ id: assets.id }).from(assets).innerJoin(table, eq(table.dramaId, assets.dramaId))
          .where(and(
            eq(assets.dramaId, dramaId), eq(table.id, entityId), eq(assets.id, assetId), like(assets.mimeType, 'image/%'),
            notExists(entityImageVersionQuery(db, dramaId, { entityId, slot, assetId })),
          ))
        await writeDbBatch(db, savedImage, [
          db.insert(entityImageVersions).values({ dramaId, userId, entityId, slot, assetId }).onConflictDoNothing(),
        ])
      }
    }
  }
}

export async function listEntityImageVersions(
  db: Db, dramaId: string, kind: EntityKind, entityId?: string,
): Promise<ReplaceEntityImageCommand[]> {
  const v = entityImageVersions
  return db.select({ entityId: v.entityId, slot: v.slot, assetId: v.assetId })
    .from(v)
    .where(and(eq(v.dramaId, dramaId), inArray(v.slot, entities[kind].slots), entityId === undefined ? undefined : eq(v.entityId, entityId)))
    .orderBy(desc(v.sequence))
}

function imageVersion(dramaId: string, entityId: string, slot: ImageSlot, assetId: string) {
  const v = entityImageVersions
  return and(eq(v.dramaId, dramaId), eq(v.entityId, entityId), eq(v.slot, slot), eq(v.assetId, assetId))
}

export function entityImageVersionQuery(db: Db, dramaId: string, command: ReplaceEntityImageCommand) {
  return db.select({ assetId: entityImageVersions.assetId }).from(entityImageVersions)
    .where(imageVersion(dramaId, command.entityId, command.slot, command.assetId))
}

export async function hasEntityImageVersion(db: Db, dramaId: string, command: ReplaceEntityImageCommand) {
  const [version] = await entityImageVersionQuery(db, dramaId, command)
  return version !== undefined
}

export async function removeEntityImageVersion(db: Db, dramaId: string, entityId: string, slot: ImageSlot, assetId: string) {
  await db.delete(entityImageVersions).where(imageVersion(dramaId, entityId, slot, assetId))
}

export async function removeEntityImageHistory(db: Db, dramaId: string, kind: EntityKind, entityId: string): Promise<string[]> {
  const v = entityImageVersions
  const removed = await db.delete(v).where(and(
    eq(v.dramaId, dramaId), eq(v.entityId, entityId), inArray(v.slot, entities[kind].slots),
  )).returning({ assetId: v.assetId })
  return [...new Set(removed.map(({ assetId }) => assetId))]
}
