import Dexie from 'dexie'
import type { Table } from 'dexie'
import { WorkspaceSnapshotSchema } from '../schema.js'
import { createId } from '../schema.js'
import { createWorkspaceSession, WorkspaceSession } from '../workspace.js'
import type { RestoreWarning } from '../workspace.js'
import { shouldCompact } from './compactor.js'

// ─── Row shapes ──────────────────────────────────────────────────────────────

export type SnapshotRow = {
  workspaceId: string
  snapshotBytes: Uint8Array
  frontier: string
  version: Uint8Array
  createdAt: number
}

export type UpdateRow = {
  workspaceId: string
  sequence: number
  bytes: Uint8Array
  createdAt: number
}

export type SuggestionRow = {
  workspaceId: string
  blockId: string
  payload: unknown
  sourceVersion: number
}

export type PreferenceRow = {
  workspaceId: string
  key: string
  value: unknown
}

// ─── Store contract ──────────────────────────────────────────────────────────

/**
 * Append-first IndexedDB persistence. The store is a structural interface so
 * tests can wrap it (e.g. to simulate a rejected write).
 */
export type WorkspaceStore = {
  readonly dbName: string
  deleteDatabase(): Promise<void>
  writeSnapshot(row: SnapshotRow): Promise<void>
  readSnapshot(workspaceId: string): Promise<SnapshotRow | undefined>
  appendUpdates(workspaceId: string, updates: UpdateRow[]): Promise<void>
  readUpdates(workspaceId: string): Promise<UpdateRow[]>
  deleteAllUpdates(workspaceId: string): Promise<void>
  updateCount(workspaceId: string): Promise<number>
  updateBytes(workspaceId: string): Promise<number>
  maxSequence(workspaceId: string): Promise<number>
  putSuggestion(row: SuggestionRow): Promise<void>
  getSuggestions(workspaceId: string): Promise<SuggestionRow[]>
  deleteSuggestion(workspaceId: string, blockId: string): Promise<void>
  putPreference(workspaceId: string, key: string, value: unknown): Promise<void>
  getPreference(workspaceId: string, key: string): Promise<unknown>
}

export async function openWorkspaceStore(dbName: string): Promise<WorkspaceStore> {
  const db = new Dexie(dbName)
  db.version(1).stores({
    workspace_snapshot: '&workspaceId, createdAt',
    workspace_updates: '[workspaceId+sequence], workspaceId, sequence, createdAt',
    parser_suggestions: '[workspaceId+blockId], workspaceId, blockId',
    local_preferences: '[workspaceId+key], workspaceId, key',
  })
  await db.open()

  const snapshot = (): Table => db.table('workspace_snapshot')
  const updates = (): Table => db.table('workspace_updates')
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

    async readSnapshot(workspaceId: string): Promise<SnapshotRow | undefined> {
      return snapshot().get(workspaceId) as Promise<SnapshotRow | undefined>
    },

    async appendUpdates(workspaceId: string, rows: UpdateRow[]): Promise<void> {
      if (rows.length === 0) return
      await updates().bulkPut(rows.map((row) => ({ ...row, workspaceId })))
    },

    async readUpdates(workspaceId: string): Promise<UpdateRow[]> {
      return (await updates()
        .where('[workspaceId+sequence]')
        .between([workspaceId, Dexie.minKey], [workspaceId, Dexie.maxKey])
        .toArray()) as UpdateRow[]
    },

    async deleteAllUpdates(workspaceId: string): Promise<void> {
      await updates().where('workspaceId').equals(workspaceId).delete()
    },

    async updateCount(workspaceId: string): Promise<number> {
      return updates().where('workspaceId').equals(workspaceId).count()
    },

    async updateBytes(workspaceId: string): Promise<number> {
      let total = 0
      await updates()
        .where('workspaceId')
        .equals(workspaceId)
        .each((row: UpdateRow) => {
          total += row.bytes.byteLength
        })
      return total
    },

    async maxSequence(workspaceId: string): Promise<number> {
      const row = (await updates()
        .where('[workspaceId+sequence]')
        .between([workspaceId, Dexie.minKey], [workspaceId, Dexie.maxKey])
        .last()) as UpdateRow | undefined
      return row?.sequence ?? 0
    },

    async putSuggestion(row: SuggestionRow): Promise<void> {
      await suggestions().put(row)
    },

    async getSuggestions(workspaceId: string): Promise<SuggestionRow[]> {
      return (await suggestions().where('workspaceId').equals(workspaceId).toArray()) as SuggestionRow[]
    },

    async deleteSuggestion(workspaceId: string, blockId: string): Promise<void> {
      await suggestions().where('[workspaceId+blockId]').equals([workspaceId, blockId]).delete()
    },

    async putPreference(workspaceId: string, key: string, value: unknown): Promise<void> {
      await preferences().put({ workspaceId, key, value })
    },

    async getPreference(workspaceId: string, key: string): Promise<unknown> {
      const row = (await preferences().get([workspaceId, key])) as PreferenceRow | undefined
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

/**
 * Subscribes to local Loro updates so the app knows when to persist. Each
 * `flush()` writes a baseline snapshot on first run, then appends the updates
 * since the persisted snapshot's version, and finally compacts once the queued
 * update volume crosses the policy threshold. A write failure is reported
 * through `getStatus()` and never touches the in-memory session.
 */
export function attachPersistence(
  session: WorkspaceSession,
  store: WorkspaceStore,
): PersistenceHandle {
  const workspaceId = session.workspaceId
  let status: PersistenceStatus = { state: 'idle' }

  const unsubscribe = session.subscribeLocalUpdates(() => {
    // A change happened; the next flush() persists it.
  })

  async function writeSnapshotRow(): Promise<SnapshotRow> {
    const row: SnapshotRow = {
      workspaceId,
      snapshotBytes: new TextEncoder().encode(JSON.stringify(session.exportSnapshot())),
      frontier: JSON.stringify(session.getFrontier()),
      version: session.getVersionBytes(),
      createdAt: Date.now(),
    }
    await store.writeSnapshot(row)
    return row
  }

  async function compactIfNeeded(): Promise<void> {
    const [count, bytes] = await Promise.all([
      store.updateCount(workspaceId),
      store.updateBytes(workspaceId),
    ])
    if (!shouldCompact(count, bytes)) return
    await writeSnapshotRow()
    await store.deleteAllUpdates(workspaceId)
  }

  async function flushInternal(): Promise<void> {
    try {
      const existing = await store.readSnapshot(workspaceId)
      if (!existing) {
        await writeSnapshotRow()
      } else {
        // Export the changes that happened since the persisted snapshot.
        const update = session.exportUpdateFrom(existing.version)
        if (update.length > 0) {
          const sequence = (await store.maxSequence(workspaceId)) + 1
          await store.appendUpdates(workspaceId, [
            { workspaceId, sequence, bytes: update, createdAt: Date.now() },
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
export async function restoreWorkspace(
  store: WorkspaceStore,
  workspaceId: string,
): Promise<WorkspaceSession> {
  const snapshot = await store.readSnapshot(workspaceId)
  const updates = await store.readUpdates(workspaceId)

  const parsed = snapshot ? parseSnapshot(snapshot.snapshotBytes) : undefined
  const session = parsed
    ? createWorkspaceSession(parsed.snapshot)
    : createWorkspaceSession()

  const warnings: RestoreWarning[] = (parsed?.repairs ?? []).map((message) => ({
    code: 'SNAPSHOT_REPAIRED',
    message,
  }))
  for (const update of updates) {
    try {
      // 导入自愈的坏块(历史写入路径产出的缺 id sceneHeading 活在 CRDT
      // 历史里)同样留痕:与快照修复同一类警告。
      for (const message of session.importUpdate(update.bytes)) {
        warnings.push({ code: 'SNAPSHOT_REPAIRED', message })
      }
    } catch (error) {
      warnings.push({
        code: 'INVALID_UPDATE',
        sequence: update.sequence,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
  session.restoreWarnings = warnings
  return session
}

function parseSnapshot(bytes: Uint8Array): {
  snapshot: ReturnType<typeof WorkspaceSnapshotSchema.parse>
  repairs: string[]
} {
  const text = new TextDecoder().decode(bytes)
  const parsed: unknown = JSON.parse(text)
  const first = WorkspaceSnapshotSchema.safeParse(parsed)
  if (first.success) return { snapshot: first.data, repairs: [] }

  // 历史坏写入曾落盘过缺稳定 id 的 sceneHeading(见线上 workspace_dreamloom
  // 事故):能修则修——给缺 blockId/sceneId 的块补发新 id 后重新校验;
  // 修不了的损坏原样抛出,绝不静默吞掉。
  const repairs: string[] = []
  repairSceneHeadingIds(parsed, repairs)
  const second = WorkspaceSnapshotSchema.safeParse(parsed)
  if (!second.success) throw first.error
  return { snapshot: second.data, repairs }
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
      const missing: string[] = []
      if (typeof node['blockId'] !== 'string' || node['blockId'] === '') {
        node['blockId'] = createId('block')
        missing.push('blockId')
      }
      if (typeof node['sceneId'] !== 'string') {
        node['sceneId'] = createId('scene')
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
