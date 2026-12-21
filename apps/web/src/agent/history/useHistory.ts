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
import type { BlockChangeSet } from '@dreamloom/script-react'
import type { AgentClientConfig } from '../api.js'
import { listHistoryBatches, listHistoryEvents } from './api.js'
import type { HistoryBatchSummary } from './api.js'
import { createHistoricalSession, isCompleteChain } from './reconstruct.js'
import { diffVersionSessions } from './version-diff.js'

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

/** Shared empty snapshot so "nothing to show" is also a stable identity. */
const NO_BATCHES: HistoryBatchesState = { batches: [], incomplete: false, loading: false }

/**
 * Batches for one episode. `version` is an external change counter: bumping it
 * refetches. A failed read keeps whatever was last shown instead of clearing it,
 * so a transient error does not blank the timeline.
 *
 * `agent` is read through a ref and the effect depends on its primitive fields,
 * mirroring `imagegen/useImageGenJobs`; callers may pass an inline config
 * object without the effect re-running on every render.
 */
export function useHistoryBatches(opts: {
  agent: AgentClientConfig | null
  dramaId: string
  episodeId: EpisodeId | null
  version: number
}): HistoryBatchesState {
  const { agent, dramaId, episodeId, version } = opts
  const [state, setState] = useState<HistoryBatchesState>(NO_BATCHES)

  const agentRef = useRef(agent)
  agentRef.current = agent
  const baseUrl = agent?.baseUrl

  useEffect(() => {
    const current = agentRef.current
    if (!current || !episodeId) {
      // Nothing to fetch: drop the previous episode's batches. The in-flight
      // run of a superseded effect is cancelled, so it can never land and the
      // state would otherwise keep a `loading: true` nobody ever clears.
      setState((prev) => (prev === NO_BATCHES ? prev : NO_BATCHES))
      return
    }
    let cancelled = false
    setState((prev) => ({ ...prev, loading: true }))
    listHistoryBatches(current, dramaId, { episodeId })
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
  }, [baseUrl, dramaId, episodeId, version])

  return state
}

const PREVIEW_CACHE_LIMIT = 8
const NO_CHANGES: BlockChangeSet[] = []

type CachedPreview = {
  previewSession: DramaSession
  changes: BlockChangeSet[]
}

/** LRU read: a hit is re-inserted so the eviction order follows recent use. */
function takeFromCache(cache: Map<string, CachedPreview>, key: string): CachedPreview | null {
  const hit = cache.get(key)
  if (!hit) return null
  cache.delete(key)
  cache.set(key, hit)
  return hit
}

function putInCache(cache: Map<string, CachedPreview>, key: string, value: CachedPreview): void {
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
  /**
   * Character-level changes from the version before `from` to the version at
   * `to`. Empty when the caller only asks for a version (`to` omitted) or when
   * the bucket produced no block text changes.
   */
  changes: BlockChangeSet[]
  loading: boolean
  /**
   * The rebuild failed (events fetch, or a throw inside
   * `createHistoricalSession`). Callers must show an error instead of falling
   * back to the live document, which is not the version that was asked for.
   */
  error: boolean
}

const NO_PREVIEW: HistoricalPreviewState = {
  previewSession: null,
  changes: NO_CHANGES,
  loading: false,
  error: false,
}

/**
 * Read-only session for the episode as it stood before `from`, plus the changes
 * between `from` and `to` when `to` is supplied. With `to`, `previewSession` is
 * the version at `to` and `changes` describe how it differs from `from`, so the
 * editor can paint added runs green and removed runs struck through. Omitting
 * `to` keeps the old version-only behaviour.
 *
 * `from: null` means "no preview" (the caller shows the live session instead);
 * a failed rebuild reports `error` rather than an empty result, so a caller can
 * tell "nothing selected yet" from "this version could not be rebuilt".
 *
 * Like `useHistoryBatches`, `agent` and `session` are read through refs so an
 * inline config/wrapper per render does not re-run the effect; the deps are
 * primitives. The cache key already ignores the session identity (a rebuild
 * seeds from the live document at request time), so this is not a behaviour
 * change.
 */
export function useHistoricalPreview(opts: {
  agent: AgentClientConfig | null
  dramaId: string
  episodeId: EpisodeId | null
  session: DramaSession
  from: number | null
  /** End of the selected bucket; omitted for a version-only preview. */
  to?: number | null
}): HistoricalPreviewState {
  const { agent, dramaId, episodeId, session, from, to } = opts
  const end = to ?? from
  const cache = useRef(new Map<string, CachedPreview>())
  const [state, setState] = useState<HistoricalPreviewState>(NO_PREVIEW)

  const agentRef = useRef(agent)
  agentRef.current = agent
  const sessionRef = useRef(session)
  sessionRef.current = session
  const baseUrl = agent?.baseUrl

  useEffect(() => {
    const current = agentRef.current
    if (!current || !episodeId || from === null || end === null) {
      setState((prev) => (prev === NO_PREVIEW ? prev : NO_PREVIEW))
      return
    }
    const key = `${episodeId}:${from}:${end}`
    const hit = takeFromCache(cache.current, key)
    if (hit) {
      setState({ ...hit, loading: false, error: false })
      return
    }

    let cancelled = false
    setState({ previewSession: null, changes: NO_CHANGES, loading: true, error: false })
    listHistoryEvents(current, dramaId, { episodeId, from })
      .then((events) => {
        // 重建成功就入缓存,即使已切走:下次切回同一时间点时省掉一次重建。
        const before = createHistoricalSession(sessionRef.current, episodeId, events, dramaId)
        const after =
          end === from
            ? before
            : createHistoricalSession(
                sessionRef.current,
                episodeId,
                events.filter((event) => event.batchStartedAt >= end),
                dramaId,
              )
        const changes = end === from ? NO_CHANGES : diffVersionSessions(before, after, episodeId)
        const preview = { previewSession: after, changes }
        putInCache(cache.current, key, preview)
        if (!cancelled) setState({ ...preview, loading: false, error: false })
      })
      .catch(() => {
        // 重建失败(含 createHistoricalSession 抛错)不能回落到实时文档。
        if (!cancelled) {
          setState({ previewSession: null, changes: NO_CHANGES, loading: false, error: true })
        }
      })
    return () => {
      cancelled = true
    }
  }, [baseUrl, dramaId, episodeId, from, end])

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
