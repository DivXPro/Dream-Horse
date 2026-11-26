import type {
  SnapshotRow,
  SuggestionRow,
  UpdateRow,
  DramaStore,
} from './indexeddb-store.js'
import { base64ToBytes, bytesToBase64 } from './http-protocol.js'
import { DramaNotFoundError, errorCodeFromBody } from '../errors.js'

// Suggestions have no dedicated server table yet; they ride on the
// preferences routes under keys with this prefix (value: { payload,
// sourceVersion }), mirroring the Dexie `parser_suggestions` table.
const SUGGESTION_KEY_PREFIX = 'suggestion:'

// ─── Wire DTOs (base64 for binary fields, mirroring the server routes) ───────

type SnapshotDto = {
  dramaId: string
  snapshotBytes: string
  frontier: string
  version: string
  createdAt: number
}

type UpdateDto = {
  dramaId: string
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
 * DramaStore backed by the DreamHorse server's drama routes
 * (`<baseUrl>/dramas/<dramaId>/...`). Binary fields travel as base64
 * via `http-protocol.ts`.
 *
 * Two deliberate semantics differences from the Dexie store:
 * - Update sequences are assigned by the server (contiguous, starting at
 *   maxSequence+1); the `sequence` field on rows passed to `appendUpdates`
 *   is ignored on the wire.
 * - The store is bound to one remote drama. Method-level drama ids
 *   equal to the bound id map to it directly; any other id is namespaced as
 *   `<boundId>~<id>` so multi-drama call sites (and the contract suite)
 *   stay isolated on a shared server.
 */
export function createHttpDramaStore(
  baseUrl: string,
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): DramaStore & { initializeSnapshot(row: SnapshotRow): Promise<void> } {
  const root = baseUrl.replace(/\/+$/, '')

  const remoteId = (id: string): string => (id === dramaId ? id : `${dramaId}~${id}`)
  const dramaUrl = (id: string, path: string): string =>
    `${root}/dramas/${encodeURIComponent(remoteId(id))}${path}`

  async function request(
    method: string,
    url: string,
    body?: unknown,
    precondition?: { 'if-none-match': '*' },
  ): Promise<{ status: number; json: unknown }> {
    const init: RequestInit = { method }
    if (body !== undefined) {
      init.headers = { 'content-type': 'application/json', ...precondition }
      init.body = JSON.stringify(body)
    }
    const response = await fetchFn(url, init)
    if (response.status === 204 || response.status === 412) return { status: response.status, json: undefined }
    return { status: response.status, json: await response.json() }
  }

  async function requestOk(method: string, url: string, body?: unknown): Promise<unknown> {
    const { status, json } = await request(method, url, body)
    if (status < 200 || status >= 300) {
      // tenancy 钩子对未注册剧目统一回 404 DRAMA_NOT_FOUND:这是「剧目不存在」,
      // 不是网络故障,也不是存档损坏,交给上层按类型提示。
      if (status === 404 && errorCodeFromBody(json) === 'DRAMA_NOT_FOUND') {
        throw new DramaNotFoundError()
      }
      throw new Error(`HttpDramaStore: ${method} ${url} failed with status ${status}`)
    }
    return json
  }

  const suggestionKey = (blockId: string): string => `${SUGGESTION_KEY_PREFIX}${blockId}`

  function snapshotDto(row: SnapshotRow): SnapshotDto {
    return {
      dramaId: row.dramaId,
      snapshotBytes: bytesToBase64(row.snapshotBytes),
      frontier: row.frontier,
      version: bytesToBase64(row.version),
      createdAt: row.createdAt,
    }
  }

  return {
    // There is no per-database handle over HTTP; the base URL identifies the
    // remote store.
    dbName: baseUrl,

    // Documented no-op: an HTTP client cannot drop the server's database.
    // Use deleteAllUpdates (and per-key preference deletes) to clear data.
    async deleteDatabase(): Promise<void> {},

    async writeSnapshot(row: SnapshotRow): Promise<void> {
      await requestOk('PUT', dramaUrl(row.dramaId, '/snapshot'), snapshotDto(row))
    },

    async initializeSnapshot(row: SnapshotRow): Promise<void> {
      const url = dramaUrl(row.dramaId, '/snapshot')
      const { status } = await request('PUT', url, snapshotDto(row), { 'if-none-match': '*' })
      if (status !== 204 && status !== 412) {
        throw new Error(`HttpDramaStore: PUT snapshot failed with status ${status}`)
      }
    },

    async readSnapshot(id: string): Promise<SnapshotRow | undefined> {
      const { status, json } = await request('GET', dramaUrl(id, '/snapshot'))
      if (status === 404) return undefined
      if (status !== 200) {
        throw new Error(`HttpDramaStore: GET snapshot failed with status ${status}`)
      }
      const dto = json as SnapshotDto
      return {
        dramaId: id,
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
      await requestOk('POST', dramaUrl(id, '/updates'), {
        updates: rows.map((row) => ({
          bytes: bytesToBase64(row.bytes),
          createdAt: row.createdAt,
        })),
      })
    },

    async readUpdates(id: string, since = 0): Promise<UpdateRow[]> {
      const json = await requestOk('GET', dramaUrl(id, `/updates?since=${since}`))
      const { updates } = json as { updates: UpdateDto[] }
      return updates.map((dto) => ({
        dramaId: id,
        sequence: dto.sequence,
        bytes: base64ToBytes(dto.bytes),
        createdAt: dto.createdAt,
      }))
    },

    async deleteAllUpdates(id: string): Promise<void> {
      await requestOk('DELETE', dramaUrl(id, '/updates'))
    },

    async updateCount(id: string): Promise<number> {
      const json = await requestOk('GET', dramaUrl(id, '/updates/meta'))
      return (json as UpdatesMetaDto).count
    },

    async updateBytes(id: string): Promise<number> {
      const json = await requestOk('GET', dramaUrl(id, '/updates/meta'))
      return (json as UpdatesMetaDto).bytes
    },

    async maxSequence(id: string): Promise<number> {
      const json = await requestOk('GET', dramaUrl(id, '/updates/meta'))
      return (json as UpdatesMetaDto).maxSequence
    },

    async putSuggestion(row: SuggestionRow): Promise<void> {
      const value: SuggestionValue = { payload: row.payload, sourceVersion: row.sourceVersion }
      await requestOk(
        'PUT',
        dramaUrl(row.dramaId, `/preferences/${encodeURIComponent(suggestionKey(row.blockId))}`),
        { value },
      )
    },

    async getSuggestions(id: string): Promise<SuggestionRow[]> {
      const json = await requestOk(
        'GET',
        dramaUrl(id, `/preferences?prefix=${encodeURIComponent(SUGGESTION_KEY_PREFIX)}`),
      )
      const { preferences } = json as PreferenceListDto
      return preferences
        .filter((row) => isSuggestionValue(row.value))
        .map((row) => ({
          dramaId: id,
          blockId: row.key.slice(SUGGESTION_KEY_PREFIX.length),
          payload: (row.value as SuggestionValue).payload,
          sourceVersion: (row.value as SuggestionValue).sourceVersion,
        }))
    },

    async deleteSuggestion(id: string, blockId: string): Promise<void> {
      await requestOk(
        'DELETE',
        dramaUrl(id, `/preferences/${encodeURIComponent(suggestionKey(blockId))}`),
      )
    },

    async putPreference(id: string, key: string, value: unknown): Promise<void> {
      await requestOk('PUT', dramaUrl(id, `/preferences/${encodeURIComponent(key)}`), { value })
    },

    async getPreference(id: string, key: string): Promise<unknown> {
      const { status, json } = await request(
        'GET',
        dramaUrl(id, `/preferences/${encodeURIComponent(key)}`),
      )
      if (status === 404) return undefined
      if (status !== 200) {
        throw new Error(`HttpDramaStore: GET preference failed with status ${status}`)
      }
      return (json as { value: unknown }).value
    },
  }
}
