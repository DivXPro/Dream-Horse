import {
  attachPersistence,
  createEpisode,
  createHttpAssetStore,
  createHttpEntityStore,
  createHttpWorkspaceStore,
  createWorkspaceSession,
  restoreWorkspace,
} from '@dreamloom/script-core'
import type {
  AssetStore,
  EntityStore,
  PersistenceHandle,
  WorkspaceSession,
} from '@dreamloom/script-core'
import { appConfig } from './config.js'

export type AppBoot = {
  workspaceId: string
  session: WorkspaceSession
  entityStore: EntityStore
  assetStore: AssetStore
  persistence: PersistenceHandle
  videoGen: { baseUrl: string; workspaceId: string; fetchFn: typeof fetch }
  imageGen: { baseUrl: string; workspaceId: string; fetchFn: typeof fetch }
  agent: { baseUrl: string; workspaceId: string; fetchFn: typeof fetch }
}

// 配置收口于 src/config.ts(SaaS 形态经 VITE_* 覆盖)。
const API_BASE = appConfig.apiBase
// Dexie database used by the pre-HTTP app; dropped once on boot.
const LEGACY_DB = 'dreamloom-web'
/**
 * Edit→flush debounce. Each HTTP flush is up to 4 requests (snapshot read,
 * update append, meta reads for the compaction policy), so flushing per
 * keystroke would hammer the server; 500ms of idle time batches a typing
 * burst into one flush while keeping the reload-loss window sub-second.
 */
const FLUSH_DEBOUNCE_MS = 500

/**
 * Boots the explicitly selected DreamLoom workspace against the server.
 *
 * `fetchFn` is injectable for integration tests (node fetch needs absolute
 * URLs); the browser default is the ambient fetch.
 */
export async function bootApp(
  workspaceId: string,
  fetchFn: typeof fetch = fetch,
): Promise<AppBoot> {
  if (typeof indexedDB !== 'undefined') {
    try {
      indexedDB.deleteDatabase(LEGACY_DB)
    } catch {
      // Best-effort legacy cleanup only.
    }
  }

  const store = createHttpWorkspaceStore(API_BASE, workspaceId, fetchFn)
  const snapshot = await store.readSnapshot(workspaceId)
  const session = snapshot
    ? await restoreWorkspace(store, workspaceId)
    : createWorkspaceSession({ workspaceId, episodes: {} })
  if (!snapshot) createEpisode(session, { title: '第 1 集' })
  const persistence = attachPersistence(session, store)
  if (!snapshot) {
    // First boot: persist the initial document as the baseline snapshot.
    await persistence.flush()
  }

  // Flush edits back to the server, debounced and serialized: every session
  // change rearms the timer, and flushes chain so a slow flush never overlaps
  // the next one (an overlapping append would race the sequence assignment).
  // attachPersistence's own subscribe callback is a deliberate no-op — the
  // app owns the flush policy (same split as the pre-HTTP App).
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  let flushChain: Promise<void> = Promise.resolve()
  session.subscribe(() => {
    if (flushTimer !== null) clearTimeout(flushTimer)
    flushTimer = setTimeout(() => {
      flushTimer = null
      flushChain = flushChain.then(() => persistence.flush())
    }, FLUSH_DEBOUNCE_MS)
  })

  const entityStore = createHttpEntityStore(API_BASE, workspaceId, fetchFn)
  await entityStore.ready
  const assetStore = createHttpAssetStore(API_BASE, workspaceId, fetchFn)

  return {
    workspaceId,
    session,
    entityStore,
    assetStore,
    persistence,
    videoGen: { baseUrl: API_BASE, workspaceId, fetchFn },
    imageGen: { baseUrl: API_BASE, workspaceId, fetchFn },
    agent: { baseUrl: API_BASE, workspaceId, fetchFn },
  }
}
