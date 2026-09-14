import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createImageJob,
  listImageGenProviders,
  listImageJobs,
  type CreateImageJobBody,
  type ImageGenJobDto,
  type ImageGenProviderDto,
} from './api.js'

/** How often running jobs are re-fetched (the server lazy-polls on read). */
const POLL_MS = 2000
/** Jobs fetched per refresh; the list endpoint clamps to 100 server-side. */
const LIST_LIMIT = 100

/** Per-refId view of the job list (what an entity card / roll step renders). */
export type RefImageState = {
  /** Latest running job — drives the progress state, disables re-generate. */
  activeJob: ImageGenJobDto | null
  /** Latest succeeded job's first image asset — what the card shows. */
  assetId: string | null
  /** The job that produced assetId (lets views auto-apply only own jobs). */
  succeededJobId: string | null
  /** Latest failed job, only when newer than the last success (retry strip). */
  failedJob: ImageGenJobDto | null
}

const EMPTY_STATE: RefImageState = {
  activeJob: null,
  assetId: null,
  succeededJobId: null,
  failedJob: null,
}

export type ImageGenClientConfig = {
  baseUrl: string
  workspaceId: string
  fetchFn?: typeof fetch
}

/**
 * Workspace image-gen jobs indexed by request.refId (characterId, locationId
 * or sceneId depending on the chain). Same lifecycle as useVideoGenJobs: one
 * hook per view, jobs load once on mount, then re-list every 2s only while any
 * job is running — the server advances async jobs on read (lazy poll), so
 * client polling is what actually moves them. `null` config disables the hook
 * entirely (tests, runtimes without the image-gen client): no fetches, every
 * ref reports EMPTY_STATE, and createJob throws.
 */
export function useImageGenJobs(config: ImageGenClientConfig | null) {
  const [providers, setProviders] = useState<ImageGenProviderDto[]>([])
  const [defaultProvider, setDefaultProvider] = useState<string | null>(null)
  const [jobs, setJobs] = useState<ImageGenJobDto[]>([])

  // The poll/refresh callbacks read config through a ref so they never
  // capture a stale one and don't need it as an effect dependency.
  const configRef = useRef(config)
  configRef.current = config

  const refresh = useCallback(async () => {
    const c = configRef.current
    if (!c) return
    try {
      setJobs(await listImageJobs(c.baseUrl, c.workspaceId, LIST_LIMIT, c.fetchFn ?? fetch))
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
        const advertised = await listImageGenProviders(baseUrl, workspaceId, fetchFn)
        if (cancelled) return
        setProviders(advertised.providers)
        setDefaultProvider(advertised.defaultProvider)
      } catch {
        // No providers advertised — the entry points render disabled.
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

  const createJob = useCallback(async (body: CreateImageJobBody): Promise<ImageGenJobDto> => {
    const c = configRef.current
    if (!c) throw new Error('image generation is not configured')
    const job = await createImageJob(c.baseUrl, c.workspaceId, body, c.fetchFn ?? fetch)
    setJobs((prev) => [job, ...prev.filter((item) => item.id !== job.id)])
    return job
  }, [])

  // Jobs arrive newest-first; group by refId and pick the meaningful ones.
  const byRef = useMemo(() => {
    const grouped = new Map<string, ImageGenJobDto[]>()
    for (const job of jobs) {
      const refId = job.request?.refId
      if (!refId) continue
      const list = grouped.get(refId)
      if (list) list.push(job)
      else grouped.set(refId, [job])
    }
    const map = new Map<string, RefImageState>()
    for (const [refId, list] of grouped) {
      const activeJob = list.find((job) => job.status === 'running') ?? null
      const succeeded = list.find((job) => job.status === 'succeeded' && job.assetIds?.length)
      const latestFailed = list.find((job) => job.status === 'failed') ?? null
      // A failure older than the latest success is stale — don't surface it.
      const failedJob =
        latestFailed && (!succeeded || latestFailed.createdAt > succeeded.createdAt)
          ? latestFailed
          : null
      map.set(refId, {
        activeJob,
        assetId: succeeded?.assetIds?.[0] ?? null,
        succeededJobId: succeeded?.id ?? null,
        failedJob,
      })
    }
    return map
  }, [jobs])

  const stateForRef = useCallback(
    (refId: string): RefImageState => byRef.get(refId) ?? EMPTY_STATE,
    [byRef],
  )

  return { providers, defaultProvider, stateForRef, createJob, refresh }
}
