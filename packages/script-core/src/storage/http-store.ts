import type {
  SnapshotRow,
  SuggestionRow,
  UpdateRow,
  WorkspaceStore,
} from './indexeddb-store.js'
import { base64ToBytes, bytesToBase64 } from './http-protocol.js'

// Suggestions have no dedicated server table yet; they ride on the
// preferences routes under keys with this prefix (value: { payload,
// sourceVersion }), mirroring the Dexie `parser_suggestions` table.
const SUGGESTION_KEY_PREFIX = 'suggestion:'

// ─── Wire DTOs (base64 for binary fields, mirroring the server routes) ───────

type SnapshotDto = {
  workspaceId: string
  snapshotBytes: string
  frontier: string
  version: string
  createdAt: number
}

type UpdateDto = {
  workspaceId: string
  sequence: number
  bytes: string
  createdAt: number
}

type UpdatesMetaDto = { count: number; bytes: number; maxSequence: number }

type PreferenceListDto = { preferences: { key: string; value: unknown }[] }

type SuggestionValue = { payload: unknown; sourceVersion: number }

function isSuggestionValue(value: unknown): value is SuggestionValue {
  return typeof value === 'object' && value !== null
}

/**
 * WorkspaceStore backed by the DreamLoom server's workspace routes
 * (`<baseUrl>/workspaces/<workspaceId>/...`). Binary fields travel as base64
 * via `http-protocol.ts`.
 *
 * Two deliberate semantics differences from the Dexie store:
 * - Update sequences are assigned by the server (contiguous, starting at
 *   maxSequence+1); the `sequence` field on rows passed to `appendUpdates`
 *   is ignored on the wire.
 * - The store is bound to one remote workspace. Method-level workspace ids
 *   equal to the bound id map to it directly; any other id is namespaced as
 *   `<boundId>~<id>` so multi-workspace call sites (and the contract suite)
 *   stay isolated on a shared server.
 */
export function createHttpWorkspaceStore(
  baseUrl: string,
  workspaceId: string,
  fetchFn: typeof fetch = fetch,
): WorkspaceStore {
  const root = baseUrl.replace(/\/+$/, '')

  const remoteId = (id: string): string => (id === workspaceId ? id : `${workspaceId}~${id}`)
  const workspaceUrl = (id: string, path: string): string =>
    `${root}/workspaces/${encodeURIComponent(remoteId(id))}${path}`

  async function request(
    method: string,
    url: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }> {
    const init: RequestInit = { method }
    if (body !== undefined) {
      init.headers = { 'content-type': 'application/json' }
      init.body = JSON.stringify(body)
    }
    const response = await fetchFn(url, init)
    if (response.status === 204) return { status: response.status, json: undefined }
    return { status: response.status, json: await response.json() }
  }

  async function requestOk(method: string, url: string, body?: unknown): Promise<unknown> {
    const { status, json } = await request(method, url, body)
    if (status < 200 || status >= 300) {
      throw new Error(`HttpWorkspaceStore: ${method} ${url} failed with status ${status}`)
    }
    return json
  }

  const suggestionKey = (blockId: string): string => `${SUGGESTION_KEY_PREFIX}${blockId}`

  return {
    // There is no per-database handle over HTTP; the base URL identifies the
    // remote store.
    dbName: baseUrl,

    // Documented no-op: an HTTP client cannot drop the server's database.
    // Use deleteAllUpdates (and per-key preference deletes) to clear data.
    async deleteDatabase(): Promise<void> {},

    async writeSnapshot(row: SnapshotRow): Promise<void> {
      const dto: SnapshotDto = {
        workspaceId: row.workspaceId,
        snapshotBytes: bytesToBase64(row.snapshotBytes),
        frontier: row.frontier,
        version: bytesToBase64(row.version),
        createdAt: row.createdAt,
      }
      await requestOk('PUT', workspaceUrl(row.workspaceId, '/snapshot'), dto)
    },

    async readSnapshot(id: string): Promise<SnapshotRow | undefined> {
      const { status, json } = await request('GET', workspaceUrl(id, '/snapshot'))
      if (status === 404) return undefined
      if (status !== 200) {
        throw new Error(`HttpWorkspaceStore: GET snapshot failed with status ${status}`)
      }
      const dto = json as SnapshotDto
      return {
        workspaceId: id,
        snapshotBytes: base64ToBytes(dto.snapshotBytes),
        frontier: dto.frontier,
        version: base64ToBytes(dto.version),
        createdAt: dto.createdAt,
      }
    },

    async appendUpdates(id: string, rows: UpdateRow[]): Promise<void> {
      if (rows.length === 0) return
      // Sequences are assigned by the server; only bytes and createdAt go on
      // the wire.
      await requestOk('POST', workspaceUrl(id, '/updates'), {
        updates: rows.map((row) => ({
          bytes: bytesToBase64(row.bytes),
          createdAt: row.createdAt,
        })),
      })
    },

    async readUpdates(id: string): Promise<UpdateRow[]> {
      const json = await requestOk('GET', workspaceUrl(id, '/updates?since=0'))
      const { updates } = json as { updates: UpdateDto[] }
      return updates.map((dto) => ({
        workspaceId: id,
        sequence: dto.sequence,
        bytes: base64ToBytes(dto.bytes),
        createdAt: dto.createdAt,
      }))
    },

    async deleteAllUpdates(id: string): Promise<void> {
      await requestOk('DELETE', workspaceUrl(id, '/updates'))
    },

    async updateCount(id: string): Promise<number> {
      const json = await requestOk('GET', workspaceUrl(id, '/updates/meta'))
      return (json as UpdatesMetaDto).count
    },

    async updateBytes(id: string): Promise<number> {
      const json = await requestOk('GET', workspaceUrl(id, '/updates/meta'))
      return (json as UpdatesMetaDto).bytes
    },

    async maxSequence(id: string): Promise<number> {
      const json = await requestOk('GET', workspaceUrl(id, '/updates/meta'))
      return (json as UpdatesMetaDto).maxSequence
    },

    async putSuggestion(row: SuggestionRow): Promise<void> {
      const value: SuggestionValue = { payload: row.payload, sourceVersion: row.sourceVersion }
      await requestOk(
        'PUT',
        workspaceUrl(row.workspaceId, `/preferences/${encodeURIComponent(suggestionKey(row.blockId))}`),
        { value },
      )
    },

    async getSuggestions(id: string): Promise<SuggestionRow[]> {
      const json = await requestOk(
        'GET',
        workspaceUrl(id, `/preferences?prefix=${encodeURIComponent(SUGGESTION_KEY_PREFIX)}`),
      )
      const { preferences } = json as PreferenceListDto
      return preferences
        .filter((row) => isSuggestionValue(row.value))
        .map((row) => ({
          workspaceId: id,
          blockId: row.key.slice(SUGGESTION_KEY_PREFIX.length),
          payload: (row.value as SuggestionValue).payload,
          sourceVersion: (row.value as SuggestionValue).sourceVersion,
        }))
    },

    async deleteSuggestion(id: string, blockId: string): Promise<void> {
      await requestOk(
        'DELETE',
        workspaceUrl(id, `/preferences/${encodeURIComponent(suggestionKey(blockId))}`),
      )
    },

    async putPreference(id: string, key: string, value: unknown): Promise<void> {
      await requestOk('PUT', workspaceUrl(id, `/preferences/${encodeURIComponent(key)}`), { value })
    },

    async getPreference(id: string, key: string): Promise<unknown> {
      const { status, json } = await request(
        'GET',
        workspaceUrl(id, `/preferences/${encodeURIComponent(key)}`),
      )
      if (status === 404) return undefined
      if (status !== 200) {
        throw new Error(`HttpWorkspaceStore: GET preference failed with status ${status}`)
      }
      return (json as { value: unknown }).value
    },
  }
}
