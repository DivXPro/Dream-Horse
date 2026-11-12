/**
 * History hooks: bucket version batches for the timeline, fetch the per-episode
 * batch list, and rebuild a read-only session for previews.
 *
 * `incomplete` is derived in exactly one place (`useHistoryBatches`, via
 * `isCompleteChain`); the preview hook only rebuilds. Rebuilding an episode is
 * the expensive part of a preview, so reconstructed sessions are cached per
 * `episodeId:from` with an LRU cap.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { HISTORY_SCALES, groupIntoBuckets } from '@dreamloom/script-core'
import type { DramaSession, EpisodeId, HistoryBucket, HistoryScale } from '@dreamloom/script-core'
import type { AgentClientConfig } from '../api.js'
import { listHistoryBatches, listHistoryEvents } from './api.js'
import type { HistoryBatchSummary } from './api.js'
import { createHistoricalSession, isCompleteChain } from './reconstruct.js'

const SCALE_KEY = 'dl.history.scale'
const DEFAULT_SCALE: HistoryScale = '5m'

/** `buildVersions` is the timeline's only use of the pure bucketing helper. */
export function buildVersions(
  batches: HistoryBatchSummary[],
  scale: HistoryScale,
  offsetMinutes: number,
): HistoryBucket<HistoryBatchSummary>[] {
  return groupIntoBuckets(batches, scale, offsetMinutes)
}

function isHistoryScale(value: string | null): value is HistoryScale {
  return value !== null && (HISTORY_SCALES as readonly string[]).includes(value)
}

/** Reading the stored scale must survive blocked storage and hand-edited values. */
function readStoredScale(): HistoryScale {
  try {
    const stored = globalThis.localStorage?.getItem(SCALE_KEY) ?? null
    return isHistoryScale(stored) ? stored : DEFAULT_SCALE
  } catch {
    return DEFAULT_SCALE
  }
}

export function useHistoryScale(): [HistoryScale, (scale: HistoryScale) => void] {
  const [scale, setScale] = useState<HistoryScale>(readStoredScale)
  const update = useCallback((next: HistoryScale) => {
    setScale(next)
    try {
      globalThis.localStorage?.setItem(SCALE_KEY, next)
    } catch {
      // 隐私模式/配额满时写入失败:本次会话仍然生效,只是刷新后不记忆。
    }
  }, [])
  return [scale, update]
}

export type HistoryBatchesState = {
  batches: HistoryBatchSummary[]
  incomplete: boolean
  loading: boolean
}

/**
 * Batches for one episode. `version` is an external change counter: bumping it
 * refetches. A failed read keeps whatever was last shown instead of clearing it,
 * so a transient error does not blank the timeline.
 */
export function useHistoryBatches(opts: {
  agent: AgentClientConfig | null
  dramaId: string
  episodeId: EpisodeId | null
  version: number
}): HistoryBatchesState {
  const { agent, dramaId, episodeId, version } = opts
  const [state, setState] = useState<HistoryBatchesState>({
    batches: [],
    incomplete: false,
    loading: false,
  })

  useEffect(() => {
    if (!agent || !episodeId) return
    let cancelled = false
    setState((prev) => ({ ...prev, loading: true }))
    listHistoryBatches(agent, dramaId, { episodeId })
      .then((batches) => {
        if (cancelled) return
        setState({ batches, incomplete: !isCompleteChain(batches), loading: false })
      })
      .catch(() => {
        if (cancelled) return
        setState((prev) => ({ ...prev, loading: false }))
      })
    return () => {
      cancelled = true
    }
  }, [agent, dramaId, episodeId, version])

  return state
}

const PREVIEW_CACHE_LIMIT = 8

/** LRU read: a hit is re-inserted so the eviction order follows recent use. */
function takeFromCache(cache: Map<string, DramaSession>, key: string): DramaSession | null {
  const hit = cache.get(key)
  if (!hit) return null
  cache.delete(key)
  cache.set(key, hit)
  return hit
}

function putInCache(cache: Map<string, DramaSession>, key: string, value: DramaSession): void {
  cache.delete(key)
  cache.set(key, value)
  while (cache.size > PREVIEW_CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

export type HistoricalPreviewState = {
  previewSession: DramaSession | null
  loading: boolean
}

/**
 * Read-only session for the episode as it stood before `from`. `from: null`
 * means "no preview" (the live session is shown instead).
 */
export function useHistoricalPreview(opts: {
  agent: AgentClientConfig | null
  dramaId: string
  episodeId: EpisodeId | null
  session: DramaSession
  from: number | null
}): HistoricalPreviewState {
  const { agent, dramaId, episodeId, session, from } = opts
  const cache = useRef(new Map<string, DramaSession>())
  const [state, setState] = useState<HistoricalPreviewState>({
    previewSession: null,
    loading: false,
  })

  useEffect(() => {
    if (!agent || !episodeId || from === null) {
      setState((prev) =>
        prev.previewSession === null && !prev.loading ? prev : { previewSession: null, loading: false },
      )
      return
    }
    const key = `${episodeId}:${from}`
    const hit = takeFromCache(cache.current, key)
    if (hit) {
      setState({ previewSession: hit, loading: false })
      return
    }

    let cancelled = false
    setState({ previewSession: null, loading: true })
    listHistoryEvents(agent, dramaId, { episodeId, from })
      .then((events) => {
        // 重建成功就入缓存,即使已切走:下次切回同一时间点时省掉一次重建。
        const preview = createHistoricalSession(session, episodeId, events, dramaId)
        putInCache(cache.current, key, preview)
        if (!cancelled) setState({ previewSession: preview, loading: false })
      })
      .catch(() => {
        if (!cancelled) setState({ previewSession: null, loading: false })
      })
    return () => {
      cancelled = true
    }
  }, [agent, dramaId, episodeId, session, from])

  return state
}

function sameIds(a: readonly EpisodeId[], b: readonly EpisodeId[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index])
}

/** Episode ids in session order, re-read whenever the session document changes. */
export function useEpisodeList(session: DramaSession): EpisodeId[] {
  const [ids, setIds] = useState<EpisodeId[]>(() => session.getEpisodeIds())

  useEffect(() => {
    const sync = () =>
      setIds((prev) => {
        const next = session.getEpisodeIds()
        return sameIds(prev, next) ? prev : next
      })
    sync()
    return session.subscribe(sync)
  }, [session])

  return ids
}
