import Dexie from 'dexie'
import type { Table } from 'dexie'
import { DramaSnapshotSchema, recoveredId } from '../schema.js'
import { createDramaSession, DramaSession } from '../drama.js'
import type { DramaPrimaryLanguage } from '../language.js'
import type { RestoreWarning } from '../drama.js'
import type { DramaId } from '../schema.js'
import { shouldCompact } from './compactor.js'
import { DramaSnapshotInvalidError } from '../errors.js'

// ─── Row shapes ──────────────────────────────────────────────────────────────

export type SnapshotRow = {
  dramaId: string
  snapshotBytes: Uint8Array
  frontier: string
  version: Uint8Array
  createdAt: number
}

export type UpdateRow = {
  dramaId: string
  sequence: number
  bytes: Uint8Array
  createdAt: number
}

export type SuggestionRow = {
  dramaId: string
  blockId: string
  payload: unknown
  sourceVersion: number
}

export type PreferenceRow = {
  dramaId: string
  key: string
  value: unknown
}

// ─── Store contract ──────────────────────────────────────────────────────────

/**
 * Append-first IndexedDB persistence. The store is a structural interface so
 * tests can wrap it (e.g. to simulate a rejected write).
 */
export type DramaStore = {
  readonly dbName: string
  deleteDatabase(): Promise<void>
  writeSnapshot(row: SnapshotRow): Promise<void>
  readSnapshot(dramaId: string): Promise<SnapshotRow | undefined>
  appendUpdates(dramaId: string, updates: UpdateRow[]): Promise<void>
  readUpdates(dramaId: string, since?: number): Promise<UpdateRow[]>
  deleteAllUpdates(dramaId: string): Promise<void>
  updateCount(dramaId: string): Promise<number>
  updateBytes(dramaId: string): Promise<number>
  maxSequence(dramaId: string): Promise<number>
  putSuggestion(row: SuggestionRow): Promise<void>
  getSuggestions(dramaId: string): Promise<SuggestionRow[]>
  deleteSuggestion(dramaId: string, blockId: string): Promise<void>
  putPreference(dramaId: string, key: string, value: unknown): Promise<void>
  getPreference(dramaId: string, key: string): Promise<unknown>
}

export async function openDramaStore(dbName: string): Promise<DramaStore> {
  const db = new Dexie(dbName)
  db.version(1).stores({
    drama_snapshot: '&dramaId, createdAt',
    drama_updates: '[dramaId+sequence], dramaId, sequence, createdAt',
    parser_suggestions: '[dramaId+blockId], dramaId, blockId',
    local_preferences: '[dramaId+key], dramaId, key',
  })
  await db.open()

  const snapshot = (): Table => db.table('drama_snapshot')
  const updates = (): Table => db.table('drama_updates')
  const suggestions = (): Table => db.table('parser_suggestions')
  const preferences = (): Table => db.table('local_preferences')

  return {
    dbName,

    async deleteDatabase(): Promise<void> {
      await db.delete()
    },

    async writeSnapshot(row: SnapshotRow): Promise<void> {
      await snapshot().put(row)
    },

    async readSnapshot(dramaId: string): Promise<SnapshotRow | undefined> {
      return snapshot().get(dramaId) as Promise<SnapshotRow | undefined>
    },

    async appendUpdates(dramaId: string, rows: UpdateRow[]): Promise<void> {
      if (rows.length === 0) return
      await updates().bulkPut(rows.map((row) => ({ ...row, dramaId })))
    },

    async readUpdates(dramaId: string, since?: number): Promise<UpdateRow[]> {
      return (await updates()
        .where('[dramaId+sequence]')
        .between([dramaId, since ?? Dexie.minKey], [dramaId, Dexie.maxKey], since === undefined)
        .toArray()) as UpdateRow[]
    },

    async deleteAllUpdates(dramaId: string): Promise<void> {
      await updates().where('dramaId').equals(dramaId).delete()
    },

    async updateCount(dramaId: string): Promise<number> {
      return updates().where('dramaId').equals(dramaId).count()
    },

    async updateBytes(dramaId: string): Promise<number> {
      let total = 0
      await updates()
        .where('dramaId')
        .equals(dramaId)
        .each((row: UpdateRow) => {
          total += row.bytes.byteLength
        })
      return total
    },

    async maxSequence(dramaId: string): Promise<number> {
      const row = (await updates()
        .where('[dramaId+sequence]')
        .between([dramaId, Dexie.minKey], [dramaId, Dexie.maxKey])
        .last()) as UpdateRow | undefined
      return row?.sequence ?? 0
    },

    async putSuggestion(row: SuggestionRow): Promise<void> {
      await suggestions().put(row)
    },

    async getSuggestions(dramaId: string): Promise<SuggestionRow[]> {
      return (await suggestions().where('dramaId').equals(dramaId).toArray()) as SuggestionRow[]
    },

    async deleteSuggestion(dramaId: string, blockId: string): Promise<void> {
      await suggestions().where('[dramaId+blockId]').equals([dramaId, blockId]).delete()
    },

    async putPreference(dramaId: string, key: string, value: unknown): Promise<void> {
      await preferences().put({ dramaId, key, value })
    },

    async getPreference(dramaId: string, key: string): Promise<unknown> {
      const row = (await preferences().get([dramaId, key])) as PreferenceRow | undefined
      return row?.value
    },
  }
}

// ─── Persistence attachment ──────────────────────────────────────────────────

export type PersistenceStatus =
  | { state: 'idle' }
  | { state: 'error'; code: 'WRITE_FAILED' }

export type PersistenceHandle = {
  flush(): Promise<void>
  getStatus(): PersistenceStatus
  dispose(): void
}

export function snapshotRowFromSession(session: DramaSession): SnapshotRow {
  return {
    dramaId: session.dramaId,
    snapshotBytes: new TextEncoder().encode(JSON.stringify(session.exportSnapshot())),
    frontier: JSON.stringify(session.getFrontier()),
    version: session.getVersionBytes(),
    createdAt: Date.now(),
  }
}

/**
 * Subscribes to local Loro updates so the app knows when to persist. Each
 * `flush()` writes a baseline snapshot on first run, then appends the updates
 * since the persisted snapshot's version, and finally compacts once the queued
 * update volume crosses the policy threshold. A write failure is reported
 * through `getStatus()` and never touches the in-memory session.
 */
export function attachPersistence(
  session: DramaSession,
  store: DramaStore,
): PersistenceHandle {
  const dramaId = session.dramaId
  let status: PersistenceStatus = { state: 'idle' }

  const unsubscribe = session.subscribeLocalUpdates(() => {
    // A change happened; the next flush() persists it.
  })

  async function compactIfNeeded(): Promise<void> {
    const [count, bytes] = await Promise.all([
      store.updateCount(dramaId),
      store.updateBytes(dramaId),
    ])
    if (!shouldCompact(count, bytes)) return
    await store.writeSnapshot(snapshotRowFromSession(session))
    await store.deleteAllUpdates(dramaId)
  }

  async function flushInternal(): Promise<void> {
    try {
      const existing = await store.readSnapshot(dramaId)
      if (!existing) {
        await store.writeSnapshot(snapshotRowFromSession(session))
      } else {
        // Export the changes that happened since the persisted snapshot.
        const update = session.exportUpdateFrom(existing.version)
        if (update.length > 0) {
          const sequence = (await store.maxSequence(dramaId)) + 1
          await store.appendUpdates(dramaId, [
            { dramaId, sequence, bytes: update, createdAt: Date.now() },
          ])
        }
      }
      await compactIfNeeded()
      status = { state: 'idle' }
    } catch {
      status = { state: 'error', code: 'WRITE_FAILED' }
    }
  }

  return {
    async flush(): Promise<void> {
      await flushInternal()
    },
    getStatus(): PersistenceStatus {
      return status
    },
    dispose(): void {
      unsubscribe()
    },
  }
}

// ─── Restore ─────────────────────────────────────────────────────────────────

/**
 * Load the latest snapshot, then import the append-only updates that follow.
 * Malformed updates are skipped and reported through `session.restoreWarnings`;
 * the last valid snapshot still opens.
 */
export async function restoreDrama(
  store: Pick<DramaStore, 'readSnapshot' | 'readUpdates'>,
  dramaId: string,
  onRecoveryUpdate?: (bytes: Uint8Array) => void,
  primaryLanguage?: DramaPrimaryLanguage,
): Promise<DramaSession> {
  const snapshot = await store.readSnapshot(dramaId)
  const updates = await store.readUpdates(dramaId)

  const parsed = snapshot ? parseSnapshot(snapshot.snapshotBytes) : undefined
  const session = parsed
    ? createDramaSession(parsed.snapshot, primaryLanguage)
    : new DramaSession(undefined, dramaId as DramaId, primaryLanguage)

  const warnings: RestoreWarning[] = (parsed?.repairs ?? []).map((message) => ({
    code: 'SNAPSHOT_REPAIRED',
    message,
  }))
  for (const update of updates) {
    try {
      session.importUpdate(update.bytes, { repair: false })
    } catch (error) {
      warnings.push({
        code: 'INVALID_UPDATE',
        sequence: update.sequence,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  const restoredVersion = session.getVersionBytes()
  const repairs = session.repairMissingSceneHeadingIds()
  for (const message of repairs) {
    warnings.push({ code: 'SNAPSHOT_REPAIRED', message })
  }
  session.migrateLegacyProductionData()
  const recoveredVersion = session.getVersionBytes()
  if (recoveredVersion.length !== restoredVersion.length ||
    recoveredVersion.some((byte, index) => byte !== restoredVersion[index])) {
    onRecoveryUpdate?.(session.exportUpdateFrom(restoredVersion))
  }
  session.restoreWarnings = warnings
  return session
}

function parseSnapshot(bytes: Uint8Array): {
  snapshot: ReturnType<typeof DramaSnapshotSchema.parse>
  repairs: string[]
} {
  const text = new TextDecoder().decode(bytes)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new DramaSnapshotInvalidError({ cause: error })
  }
  // 2026-11 的 workspace→drama 改名只动了持久化字段名：改名前的快照顶层仍是
  // `workspaceId`。这是已知的一次性旧格式，读取时直接采纳，不当作损坏告警。
  adoptLegacyDramaId(parsed)
  const first = DramaSnapshotSchema.safeParse(parsed)
  if (first.success) return { snapshot: first.data, repairs: [] }

  // 历史坏写入曾落盘过缺稳定 id 的 sceneHeading(见线上 dreamloom
  // 事故):能修则修——给缺 blockId/sceneId 的块补发新 id 后重新校验;
  // 修不了的损坏原样抛出,绝不静默吞掉。
  const repairs: string[] = []
  repairSceneHeadingIds(parsed, repairs)
  const second = DramaSnapshotSchema.safeParse(parsed)
  if (!second.success) throw new DramaSnapshotInvalidError({ cause: first.error })
  return { snapshot: second.data, repairs }
}

/**
 * 采纳改名前的顶层 `workspaceId` 作为 `dramaId`。
 *
 * 只处理快照对象自身这一个字段：episodes / blocks / 实体 id 都不含旧名，
 * 所以不做递归改写，避免误伤正文里的同名字符串。
 */
function adoptLegacyDramaId(parsed: unknown): void {
  if (typeof parsed !== 'object' || parsed === null) return
  const node = parsed as Record<string, unknown>
  if (typeof node['dramaId'] === 'string') return
  const legacy = node['workspaceId']
  if (typeof legacy !== 'string') return
  node['dramaId'] = legacy
  delete node['workspaceId']
}

/**
 * 给缺 `blockId`/`sceneId` 的 sceneHeading 块补发稳定 id,每修一块记一条
 * 人类可读 note。只动这两类 id 字段,其余字段保持原样。
 */
function repairSceneHeadingIds(parsed: unknown, repairs: string[]): void {
  if (typeof parsed !== 'object' || parsed === null) return
  const episodes = (parsed as { episodes?: unknown }).episodes
  if (typeof episodes !== 'object' || episodes === null) return
  for (const [episodeId, episode] of Object.entries(episodes)) {
    const blocks = (episode as { blocks?: unknown }).blocks
    if (!Array.isArray(blocks)) continue
    blocks.forEach((block, index) => {
      if (typeof block !== 'object' || block === null) return
      const node = block as Record<string, unknown>
      if (node['type'] !== 'sceneHeading') return
      const key = JSON.stringify([episodeId, index])
      const missing: string[] = []
      if (typeof node['blockId'] !== 'string' || node['blockId'] === '') {
        node['blockId'] = recoveredId('block', key)
        missing.push('blockId')
      }
      if (typeof node['sceneId'] !== 'string' || node['sceneId'] === '') {
        node['sceneId'] = recoveredId('scene', key)
        missing.push('sceneId')
      }
      if (missing.length > 0) {
        repairs.push(
          `第 ${index + 1} 块(${episodeId})sceneHeading 缺 ${missing.join(' 与 ')},已补发新 id`,
        )
      }
    })
  }
}
