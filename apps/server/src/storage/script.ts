import { and, asc, eq, gt, max } from 'drizzle-orm'
import { base64ToBytes, restoreDrama } from '@dreamloom/script-core'
import { serialByKey } from '@dreamloom/agent-runtime/serial-by-key'
import type { Db } from '../db/index.js'
import { dramaSnapshot, dramaUpdates } from '../db/schema.js'

export const withDramaScriptLock = serialByKey()

export async function readDramaSnapshot(db: Db, dramaId: string) {
  const [row] = await db.select().from(dramaSnapshot).where(eq(dramaSnapshot.dramaId, dramaId))
  return row
}

export async function readDramaUpdates(db: Db, dramaId: string, since?: number) {
  return await db.select().from(dramaUpdates)
    .where(and(eq(dramaUpdates.dramaId, dramaId), since === undefined ? undefined : gt(dramaUpdates.sequence, since)))
    .orderBy(asc(dramaUpdates.sequence))
}

export async function sequenceDramaUpdates(db: Db, dramaId: string, updates: { bytes: string; createdAt: number }[]) {
  const [row] = await db.select({ latest: max(dramaUpdates.sequence) }).from(dramaUpdates)
    .where(eq(dramaUpdates.dramaId, dramaId))
  const first = (row?.latest ?? 0) + 1
  return updates.map(({ bytes, createdAt }, index) => ({ dramaId, sequence: first + index, bytes, createdAt }))
}

export function readDramaSession(
  db: Db,
  dramaId: string,
  onRecoveryUpdate?: (bytes: Uint8Array) => void,
) {
  return restoreDrama({
    async readSnapshot(id) {
      const row = await readDramaSnapshot(db, id)
      return row && { ...row, snapshotBytes: base64ToBytes(row.snapshotBytes), version: base64ToBytes(row.version) }
    },
    async readUpdates(id) {
      const rows = await readDramaUpdates(db, id)
      return rows.map((row) => ({ ...row, bytes: base64ToBytes(row.bytes) }))
    },
  }, dramaId, onRecoveryUpdate)
}
