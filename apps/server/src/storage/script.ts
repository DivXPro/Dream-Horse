import { and, asc, eq, gt } from 'drizzle-orm'
import { base64ToBytes, restoreDrama } from '@dreamloom/script-core'
import type { Db } from '../db/index.js'
import { dramaSnapshot, dramaUpdates } from '../db/schema.js'

export async function readDramaSnapshot(db: Db, dramaId: string) {
  const [row] = await db.select().from(dramaSnapshot).where(eq(dramaSnapshot.dramaId, dramaId))
  return row
}

export async function readDramaUpdates(db: Db, dramaId: string, since?: number) {
  return await db.select().from(dramaUpdates)
    .where(and(eq(dramaUpdates.dramaId, dramaId), since === undefined ? undefined : gt(dramaUpdates.sequence, since)))
    .orderBy(asc(dramaUpdates.sequence))
}

export function readDramaSession(db: Db, dramaId: string) {
  return restoreDrama({
    async readSnapshot(id) {
      const row = await readDramaSnapshot(db, id)
      return row && { ...row, snapshotBytes: base64ToBytes(row.snapshotBytes), version: base64ToBytes(row.version) }
    },
    async readUpdates(id) {
      const rows = await readDramaUpdates(db, id)
      return rows.map((row) => ({ ...row, bytes: base64ToBytes(row.bytes) }))
    },
  }, dramaId)
}
