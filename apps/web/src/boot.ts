import {
  attachPersistence,
  createEpisode,
  createHttpAssetStore,
  createHttpEntityStore,
  createHttpDramaStore,
  createDramaSession,
  restoreDrama,
} from '@dreamloom/script-core'
import type {
  AssetStore,
  EntityStore,
  PersistenceHandle,
  DramaSession,
} from '@dreamloom/script-core'
import { appConfig } from './config.js'

export type AppBoot = {
  dramaId: string
  session: DramaSession
  entityStore: EntityStore
  assetStore: AssetStore
  persistence: PersistenceHandle
  videoGen: { baseUrl: string; dramaId: string; fetchFn: typeof fetch }
  imageGen: { baseUrl: string; dramaId: string; fetchFn: typeof fetch }
  agent: { baseUrl: string; dramaId: string; fetchFn: typeof fetch }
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
 * Boots the explicitly selected DreamLoom drama against the server.
 *
 * `fetchFn` is injectable for integration tests (node fetch needs absolute
 * URLs); the browser default is the ambient fetch.
 */
export async function bootApp(
  dramaId: string,
  fetchFn: typeof fetch = fetch,
): Promise<AppBoot> {
  if (typeof indexedDB !== 'undefined') {
    try {
      indexedDB.deleteDatabase(LEGACY_DB)
    } catch {
      // Best-effort legacy cleanup only.
    }
  }

  const store = createHttpDramaStore(API_BASE, dramaId, fetchFn)
  const snapshot = await store.readSnapshot(dramaId)
  const session = snapshot
    ? await restoreDrama(store, dramaId)
    : createDramaSession({ dramaId, episodes: {} })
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

  const entityStore = createHttpEntityStore(API_BASE, dramaId, fetchFn)
  await entityStore.ready
  const assetStore = createHttpAssetStore(API_BASE, dramaId, fetchFn)

  return {
    dramaId,
    session,
    entityStore,
    assetStore,
    persistence,
    videoGen: { baseUrl: API_BASE, dramaId, fetchFn },
    imageGen: { baseUrl: API_BASE, dramaId, fetchFn },
    agent: { baseUrl: API_BASE, dramaId, fetchFn },
  }
}
