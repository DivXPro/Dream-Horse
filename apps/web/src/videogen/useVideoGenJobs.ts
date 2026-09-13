import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createVideoJob,
  listVideoGenProviders,
  listVideoJobs,
  type CreateVideoJobBody,
  type VideoGenJobDto,
  type VideoGenProviderDto,
} from './api.js'

/** How often running jobs are re-fetched (the server lazy-polls on read). */
const POLL_MS = 2000
/** Jobs fetched per refresh; the list endpoint clamps to 100 server-side. */
const LIST_LIMIT = 100

/** Per-shot view of the job list (what a canvas card renders). */
export type ShotVideoState = {
  /** Latest running job — drives the progress overlay, disables 生成视频. */
  activeJob: VideoGenJobDto | null
  /** Latest succeeded job's first video asset — what the card plays. */
  videoAssetId: string | null
  /** Latest failed job, only when newer than the last success (retry strip). */
  failedJob: VideoGenJobDto | null
}

const EMPTY_STATE: ShotVideoState = { activeJob: null, videoAssetId: null, failedJob: null }

export type VideoGenClientConfig = {
  baseUrl: string
  workspaceId: string
  fetchFn?: typeof fetch
}

/**
 * Workspace video-gen jobs indexed by shotId, for the storyboard canvas. One
 * hook instance per view (not per card) so a scene of cards costs one list
 * fetch: jobs load once on mount, then re-list every 2s only while any job is
 * running — the server advances async jobs on read (lazy poll), so client
 * polling is what actually moves them. `null` config disables the hook
 * entirely (tests, runtimes without the video-gen client): no fetches, every
 * shot reports EMPTY_STATE, and createJob throws.
 */
export function useVideoGenJobs(config: VideoGenClientConfig | null) {
  const [providers, setProviders] = useState<VideoGenProviderDto[]>([])
  const [defaultProvider, setDefaultProvider] = useState<string | null>(null)
  const [jobs, setJobs] = useState<VideoGenJobDto[]>([])

  // The poll/refresh callbacks read config through a ref so they never
  // capture a stale one and don't need it as an effect dependency.
  const configRef = useRef(config)
  configRef.current = config

  const refresh = useCallback(async () => {
    const c = configRef.current
    if (!c) return
    try {
      setJobs(await listVideoJobs(c.baseUrl, c.workspaceId, LIST_LIMIT, c.fetchFn ?? fetch))
    } catch {
      // Polling is best-effort: a transient failure keeps the last snapshot.
    }
  }, [])

  const baseUrl = config?.baseUrl
  const workspaceId = config?.workspaceId

  // Initial load: provider capabilities (dialog options) + the job list.
  useEffect(() => {
    if (!baseUrl || !workspaceId) return
    const fetchFn = configRef.current?.fetchFn ?? fetch
    let cancelled = false
    void (async () => {
      try {
        const advertised = await listVideoGenProviders(baseUrl, workspaceId, fetchFn)
        if (cancelled) return
        setProviders(advertised.providers)
        setDefaultProvider(advertised.defaultProvider)
      } catch {
        // No providers advertised — the entry point renders disabled.
      }
      if (!cancelled) await refresh()
    })()
    return () => {
      cancelled = true
    }
  }, [baseUrl, workspaceId, refresh])

  // Poll only while something can still advance.
  const hasRunning = jobs.some((job) => job.status === 'running')
  useEffect(() => {
    if (!hasRunning) return
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [hasRunning, refresh])

  const createJob = useCallback(async (body: CreateVideoJobBody): Promise<VideoGenJobDto> => {
    const c = configRef.current
    if (!c) throw new Error('video generation is not configured')
    const job = await createVideoJob(c.baseUrl, c.workspaceId, body, c.fetchFn ?? fetch)
    setJobs((prev) => [job, ...prev.filter((item) => item.id !== job.id)])
    return job
  }, [])

  // Jobs arrive newest-first; group by shotId and pick the meaningful ones.
  const byShot = useMemo(() => {
    const grouped = new Map<string, VideoGenJobDto[]>()
    for (const job of jobs) {
      const shotId = job.request?.shotId
      if (!shotId) continue
      const list = grouped.get(shotId)
      if (list) list.push(job)
      else grouped.set(shotId, [job])
    }
    const map = new Map<string, ShotVideoState>()
    for (const [shotId, list] of grouped) {
      const activeJob = list.find((job) => job.status === 'running') ?? null
      const succeeded = list.find((job) => job.status === 'succeeded' && job.assetIds?.length)
      const latestFailed = list.find((job) => job.status === 'failed') ?? null
      // A failure older than the latest success is stale — don't surface it.
      const failedJob =
        latestFailed && (!succeeded || latestFailed.createdAt > succeeded.createdAt)
          ? latestFailed
          : null
      map.set(shotId, {
        activeJob,
        videoAssetId: succeeded?.assetIds?.[0] ?? null,
        failedJob,
      })
    }
    return map
  }, [jobs])

  const stateForShot = useCallback(
    (shotId: string): ShotVideoState => byShot.get(shotId) ?? EMPTY_STATE,
    [byShot],
  )

  return { providers, defaultProvider, stateForShot, createJob, refresh }
}
