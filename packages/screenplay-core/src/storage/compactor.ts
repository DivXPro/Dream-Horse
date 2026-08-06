/**
 * Snapshot compaction policy: refresh the snapshot once enough append-only
 * updates have accumulated, either by row count or by byte volume.
 */
export const COMPACTION_UPDATE_COUNT = 100
export const COMPACTION_UPDATE_BYTES = 2 * 1024 * 1024 // 2 MiB

export function shouldCompact(updateCount: number, updateBytes: number): boolean {
  return updateCount >= COMPACTION_UPDATE_COUNT || updateBytes >= COMPACTION_UPDATE_BYTES
}
