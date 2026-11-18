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
  DramaContentLanguage,
  DramaMedium,
} from '@dreamloom/script-core'
import type { TFunction } from 'i18next'
import type { AgentClientConfig } from './agent/api.js'
import { postHistoryBatches } from './agent/history/api.js'
import { HistoryRecorder } from './agent/history/recorder.js'
import { appConfig } from './config.js'
import { getDrama } from './dramas/api.js'
import { getI18n } from './i18n/index.js'

export type AppBoot = {
  dramaId: string
  dramaName: string
  medium: DramaMedium
  session: DramaSession
  entityStore: EntityStore
  assetStore: AssetStore
  persistence: PersistenceHandle
  videoGen: { baseUrl: string; dramaId: string; fetchFn: typeof fetch; contentLanguage: () => DramaContentLanguage | undefined }
  imageGen: { baseUrl: string; dramaId: string; fetchFn: typeof fetch; contentLanguage: () => DramaContentLanguage | undefined }
  agent: { baseUrl: string; dramaId: string; fetchFn: typeof fetch }
  /** Script-history capture, subscribed to this boot's session by the time boot returns. */
  history: HistoryRecorder
  /**
   * Tear this boot down: flush the history recorder's pending batches, then
   * unsubscribe it from the session and drop its page-lifecycle listeners.
   * Idempotent; call it when the drama is switched or boot is retried.
   */
  dispose: () => void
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
 * URLs); the browser default is the ambient fetch. `translate` is injectable
 * for boot tests that run without the browser i18n singleton.
 */
export async function bootApp(
  dramaId: string,
  fetchFn: typeof fetch = fetch,
  translate?: TFunction,
): Promise<AppBoot> {
  if (typeof indexedDB !== 'undefined') {
    try {
      indexedDB.deleteDatabase(LEGACY_DB)
    } catch {
      // Best-effort legacy cleanup only.
    }
  }

  const store = createHttpDramaStore(API_BASE, dramaId, fetchFn)
  const drama = await getDrama(dramaId, fetchFn)
  const snapshot = await store.readSnapshot(dramaId)
  const session = snapshot
    ? await restoreDrama(store, dramaId)
    : createDramaSession({ dramaId, episodes: {} })
  if (!snapshot) {
    const t = translate ?? getI18n().t.bind(getI18n())
    createEpisode(session, { title: t('script.episode.newTitle', { n: 1 }) })
  }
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

  const agent: AgentClientConfig = { baseUrl: API_BASE, dramaId, fetchFn }
  // History capture starts with the session: every local write (typing, drag,
  // AI tool call, undo) is diffed into batches and posted to the server. The
  // recorder coalesces on its own, so this needs no flush policy of its own.
  const history = new HistoryRecorder({
    session,
    post: (batches) => postHistoryBatches(agent, dramaId, batches),
  })
  const stopHistory = history.start()
  // 关页/切后台时把未发出的批次冲出去——待发批次只存在内存里。
  const flushPending = () => {
    void history.flush()
  }
  const flushWhenHidden = () => {
    if (document.visibilityState === 'hidden') void history.flush()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushPending)
    document.addEventListener('visibilitychange', flushWhenHidden)
  }
  // window 上的监听器是 GC root:留着会把本剧的 LoroDoc 连同整棵文档树一直
  // 钉在内存里,并且每切换一次剧目就多一份陈旧的 visibilitychange 处理器去
  // flush 已死的 recorder。所以 boot 必须可拆。
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', flushPending)
      document.removeEventListener('visibilitychange', flushWhenHidden)
    }
    // 切换剧目会丢掉这个 recorder:先把它手里最后一批(≤2s 的空闲窗口)发出去,
    // 再拆订阅/定时器——否则那次切换之后的编辑静默消失。
    // stopHistory 必须等 flush 落定之后再跑:flush 的同步部分只走到第一个
    // await,若此时先清掉重试定时器,失败的那次上报随后 enqueueRetry 会重新
    // 武装一个定时器,把已切走的 recorder(连同它的 LoroDoc)钉在内存里。
    void history.flush().finally(stopHistory)
  }

  return {
    dramaId,
    dramaName: drama.name,
    medium: drama.medium ?? 'series',
    session,
    entityStore,
    assetStore,
    persistence,
    videoGen: { baseUrl: API_BASE, dramaId, fetchFn, contentLanguage: () => session.getContentLanguage() },
    imageGen: { baseUrl: API_BASE, dramaId, fetchFn, contentLanguage: () => session.getContentLanguage() },
    agent,
    history,
    dispose,
  }
}
