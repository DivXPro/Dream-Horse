import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DramaContentLanguage } from '@dreamloom/script-core'
import {
  createAgentJob,
  createImageJob,
  listImageGenProviders,
  listImageJobs,
  type CreateImageJobBody,
  type ImageGenJobDto,
  type ImageGenProviderDto,
} from './api.js'

/** Active jobs are also advanced by the server-side background sweep. */
const POLL_MS = 2000
/** Jobs fetched per refresh; the list endpoint clamps to 100 server-side. */
const LIST_LIMIT = 100
/** 本地乐观占位任务 id 前缀:createJob 提交期间代表「正在生成」。 */
const OPTIMISTIC_PREFIX = 'optimistic-'
const ACTIVE_STATUSES = new Set<ImageGenJobDto['status']>(['queued', 'running', 'finalizing'])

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
  dramaId: string
  fetchFn?: typeof fetch
  /** Reads the current drama language at submission time. */
  contentLanguage?: () => DramaContentLanguage | undefined
}

/**
 * Drama image-gen jobs indexed by request.refId (characterId, setId
 * or sceneId depending on the chain). Same lifecycle as useVideoGenJobs: one
 * hook per view, jobs load once on mount, then re-list every 2s only while any
 * job is active — the server advances jobs on read and in its sweep, so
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
      const serverJobs = await listImageJobs(c.baseUrl, c.dramaId, LIST_LIMIT, c.fetchFn ?? fetch)
      // 服务端列表不含仍在提交中的乐观占位——合并保留,否则首次轮询
      // 会把进度条抹掉。
      setJobs((prev) => [
        ...serverJobs,
        ...prev.filter((job) => job.id.startsWith(OPTIMISTIC_PREFIX)),
      ])
    } catch {
      // Polling is best-effort: a transient failure keeps the last snapshot.
    }
  }, [])

  const baseUrl = config?.baseUrl
  const dramaId = config?.dramaId

  // Initial load: provider capabilities (dialog options) + the job list.
  useEffect(() => {
    if (!baseUrl || !dramaId) return
    const fetchFn = configRef.current?.fetchFn ?? fetch
    let cancelled = false
    void (async () => {
      try {
        const advertised = await listImageGenProviders(baseUrl, dramaId, fetchFn)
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
  }, [baseUrl, dramaId, refresh])

  // Poll only while something can still advance.
  const hasActive = jobs.some((job) => ACTIVE_STATUSES.has(job.status))
  useEffect(() => {
    if (!hasActive) return
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [hasActive, refresh])

  const createJob = useCallback(async (
    body: CreateImageJobBody,
    options?: { agent?: boolean; beforeSubmit?: () => Promise<void> },
  ): Promise<ImageGenJobDto> => {
    const c = configRef.current
    if (!c) throw new Error('image generation is not configured')
    // 同步执行的 provider(minimax 等)在 POST 内跑完整个生成,返回时任务已
    // 是终态——没有占位的话 activeJob 恒为空,进度条一次都渲染不出来(用
    // 户看到「点了没反应,刷新后图才出现」)。先插一个本地 running 占位驱
    // 动进度条与按钮禁用;POST 返回后用真实任务替换,失败则撤掉占位。
    const optimistic: ImageGenJobDto = {
      id: `${OPTIMISTIC_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      dramaId: c.dramaId,
      provider: '',
      model: null,
      status: 'running',
      request: body as ImageGenJobDto['request'],
      assetIds: null,
      error: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    setJobs((prev) => [optimistic, ...prev])
    try {
      if (options?.beforeSubmit) await options.beforeSubmit()
      const submit = options?.agent === false ? createImageJob : createAgentJob
      const contentLanguage = c.contentLanguage?.()
      const job = await submit(
        c.baseUrl,
        c.dramaId,
        contentLanguage ? { ...body, contentLanguage } : body,
        c.fetchFn ?? fetch,
      )
      setJobs((prev) => [job, ...prev.filter((item) => item.id !== optimistic.id && item.id !== job.id)])
      return job
    } catch (err) {
      setJobs((prev) => prev.filter((item) => item.id !== optimistic.id))
      throw err
    }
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
      const activeJob = list.find((job) => ACTIVE_STATUSES.has(job.status)) ?? null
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

  const capabilitiesReady = providers.some((provider) => provider.id === defaultProvider)
  const maxReferences =
    providers.find((provider) => provider.id === defaultProvider)?.capabilities.maxReferences ??
    Number.POSITIVE_INFINITY

  return {
    providers,
    defaultProvider,
    capabilitiesReady,
    maxReferences,
    stateForRef,
    createJob,
    refresh,
  }
}
