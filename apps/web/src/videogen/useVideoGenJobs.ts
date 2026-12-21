import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DramaContentLanguage } from '@dreamloom/script-core'
import {
  checkVideoPreflight,
  createAgentVideoJob,
  createVideoJob,
  listRollVideoPreviews,
  listVideoGenProviders,
  listVideoJobs,
  type CreateVideoJobBody,
  type RollVideoPreview,
  type VideoGenJobDto,
  type VideoGenProviderDto,
  type VideoPreflightBody,
} from './api.js'

/** Active jobs are also advanced by the server-side background sweep. */
const POLL_MS = 2000
/** Jobs fetched per refresh; the list endpoint clamps to 100 server-side. */
const LIST_LIMIT = 100

const ACTIVE_JOB_STATUSES = new Set<VideoGenJobDto['status']>([
  'queued',
  'preparing_subject',
  'submitting_video',
  'running',
  'finalizing',
])

function isActiveJob(job: VideoGenJobDto): boolean {
  return ACTIVE_JOB_STATUSES.has(job.status)
}

/** Per-shot view of the job list (what a canvas card renders). */
export type ShotVideoState = {
  /** Latest running job — drives the progress overlay, disables 生成视频. */
  activeJob: VideoGenJobDto | null
  /** Latest succeeded job's first video asset — what the card plays. */
  videoAssetId: string | null
  /** Latest failed job, only when newer than the last success (retry strip). */
  failedJob: VideoGenJobDto | null
  /** The composed prompt of the latest succeeded job (最终提示词 display). */
  latestComposedPrompt: string | null
}

const EMPTY_STATE: ShotVideoState = {
  activeJob: null,
  videoAssetId: null,
  failedJob: null,
  latestComposedPrompt: null,
}

/** One 历史版本 entry: a succeeded roll-level job's playable result. */
export type SceneVideoVersion = {
  jobId: string
  videoAssetId: string
  lastFrameAssetId: string | null
  createdAt: number
}

/** Per-scene (胶片) view of the job list — what the flow shoot node renders. */
export type SceneVideoState = {
  /** Latest running roll job — drives the 拍摄中 overlay. */
  activeJob: VideoGenJobDto | null
  /** Latest failed job, only when newer than the last success. */
  failedJob: VideoGenJobDto | null
  /** All succeeded jobs for the scene, newest first (历史版本). */
  versions: SceneVideoVersion[]
  /** Newest succeeded job's last frame — 尾帧接力 source for the NEXT roll. */
  latestLastFrameAssetId: string | null
}

const EMPTY_SCENE_STATE: SceneVideoState = {
  activeJob: null,
  failedJob: null,
  versions: [],
  latestLastFrameAssetId: null,
}

export type VideoGenClientConfig = {
  baseUrl: string
  dramaId: string
  fetchFn?: typeof fetch
  /** Reads the current drama language at submission time. */
  contentLanguage?: () => DramaContentLanguage | undefined
}

/**
 * Drama video-gen jobs indexed by shotId, for the storyboard canvas. One
 * hook instance per view (not per card) so a scene of cards costs one list
 * fetch: jobs load once on mount, then re-list every 2s only while any job is
 * active — the server advances jobs on read and in its sweep, so client
 * polling is what actually moves them. `null` config disables the hook
 * entirely (tests, runtimes without the video-gen client): no fetches, every
 * shot reports EMPTY_STATE, and createJob throws.
 */
export function useVideoGenJobs(config: VideoGenClientConfig | null) {
  const [providers, setProviders] = useState<VideoGenProviderDto[]>([])
  const [defaultProvider, setDefaultProvider] = useState<string | null>(null)
  const [providersLoaded, setProvidersLoaded] = useState(false)
  const [jobs, setJobs] = useState<VideoGenJobDto[]>([])
  const [jobsLoaded, setJobsLoaded] = useState(false)
  const [rollPreviews, setRollPreviews] = useState<RollVideoPreview[]>([])

  // The poll/refresh callbacks read config through a ref so they never
  // capture a stale one and don't need it as an effect dependency.
  const configRef = useRef(config)
  configRef.current = config

  const refresh = useCallback(async () => {
    const c = configRef.current
    if (!c) return
    try {
      setJobs(await listVideoJobs(c.baseUrl, c.dramaId, LIST_LIMIT, c.fetchFn ?? fetch))
      setJobsLoaded(true)
    } catch {
      // Polling is best-effort: a transient failure keeps the last snapshot.
    }
  }, [])

  const baseUrl = config?.baseUrl
  const dramaId = config?.dramaId

  useEffect(() => {
    setRollPreviews([])
    if (!baseUrl || !dramaId) return
    let cancelled = false
    void listRollVideoPreviews(baseUrl, dramaId, configRef.current?.fetchFn ?? fetch)
      .then((previews) => {
        if (!cancelled) setRollPreviews(previews ?? [])
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [baseUrl, dramaId])

  // Initial load: provider capabilities (dialog options) + the job list.
  useEffect(() => {
    if (!baseUrl || !dramaId) return
    const fetchFn = configRef.current?.fetchFn ?? fetch
    let cancelled = false
    void (async () => {
      try {
        const advertised = await listVideoGenProviders(baseUrl, dramaId, fetchFn)
        if (cancelled) return
        setProviders(advertised.providers)
        setDefaultProvider(advertised.defaultProvider)
      } catch {
        // No providers advertised — the entry point renders disabled.
      }
      if (!cancelled) setProvidersLoaded(true)
      if (!cancelled) await refresh()
    })()
    return () => {
      cancelled = true
    }
  }, [baseUrl, dramaId, refresh])

  // Poll only while something can still advance.
  const hasActive = jobs.some(isActiveJob)
  useEffect(() => {
    if (!hasActive) return
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [hasActive, refresh])

  const createJob = useCallback(async (
    body: CreateVideoJobBody,
    options?: { agent?: boolean },
  ): Promise<VideoGenJobDto> => {
    const c = configRef.current
    if (!c) throw new Error('video generation is not configured')
    const create = options?.agent === true ? createAgentVideoJob : createVideoJob
    const contentLanguage = c.contentLanguage?.()
    const job = await create(
      c.baseUrl,
      c.dramaId,
      contentLanguage ? { ...body, contentLanguage } : body,
      c.fetchFn ?? fetch,
    )
    setJobs((prev) => [job, ...prev.filter((item) => item.id !== job.id)])
    return job
  }, [])

  const checkPreflight = useCallback(async (body: VideoPreflightBody) => {
    const config = configRef.current
    if (!config) throw new Error('video generation is not configured')
    await checkVideoPreflight(config.baseUrl, config.dramaId, body, config.fetchFn ?? fetch)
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
      const activeJob = list.find(isActiveJob) ?? null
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
        latestComposedPrompt: succeeded?.request?.composedPrompt ?? null,
      })
    }
    return map
  }, [jobs])

  const stateForShot = useCallback(
    (shotId: string): ShotVideoState => byShot.get(shotId) ?? EMPTY_STATE,
    [byShot],
  )

  // Roll-level grouping (制片): jobs carry request.sceneId/rollId instead of
  // shotId. New jobs group by rollId; legacy jobs (no rollId) group by sceneId
  // and surface on that scene's FIRST roll (stateForRoll's legacySceneId).
  const summarizeRollJobs = (list: VideoGenJobDto[]): SceneVideoState => {
    const activeJob = list.find(isActiveJob) ?? null
    const succeededJobs = list.filter((job) => job.status === 'succeeded' && job.assetIds?.length)
    const latestFailed = list.find((job) => job.status === 'failed') ?? null
    const latestSucceeded = succeededJobs[0] ?? null
    // A failure older than the latest success is stale — don't surface it.
    const failedJob =
      latestFailed && (!latestSucceeded || latestFailed.createdAt > latestSucceeded.createdAt)
        ? latestFailed
        : null
    return {
      activeJob,
      failedJob,
      versions: succeededJobs.map((job) => ({
        jobId: job.id,
        videoAssetId: job.assetIds![0]!,
        lastFrameAssetId: job.lastFrameAssetId,
        createdAt: job.createdAt,
      })),
      latestLastFrameAssetId: latestSucceeded?.lastFrameAssetId ?? null,
    }
  }

  const rollJobs = useMemo(() => {
    const byRoll = new Map<string, VideoGenJobDto[]>()
    const legacyByScene = new Map<string, VideoGenJobDto[]>()
    for (const job of jobs) {
      if (job.request?.rollId) {
        const list = byRoll.get(job.request.rollId)
        if (list) list.push(job)
        else byRoll.set(job.request.rollId, [job])
      } else if (job.request?.sceneId) {
        const list = legacyByScene.get(job.request.sceneId)
        if (list) list.push(job)
        else legacyByScene.set(job.request.sceneId, [job])
      }
    }
    return { byRoll, legacyByScene }
  }, [jobs])

  const byScene = useMemo(() => {
    const grouped = new Map<string, VideoGenJobDto[]>()
    for (const job of jobs) {
      const sceneId = job.request?.sceneId
      if (!sceneId) continue
      const list = grouped.get(sceneId)
      if (list) list.push(job)
      else grouped.set(sceneId, [job])
    }
    const map = new Map<string, SceneVideoState>()
    for (const [sceneId, list] of grouped) {
      map.set(sceneId, summarizeRollJobs(list))
    }
    return map
  }, [jobs])

  const stateForScene = useCallback(
    (sceneId: string): SceneVideoState => byScene.get(sceneId) ?? EMPTY_SCENE_STATE,
    [byScene],
  )

  /**
   * Per-roll view. `legacySceneId` should be passed only by the scene's first
   * roll: jobs persisted before rollId existed group under their sceneId and
   * are attributed to that roll.
   */
  const stateForRoll = useCallback(
    (rollId: string, legacySceneId?: string): SceneVideoState => {
      const own = rollJobs.byRoll.get(rollId) ?? []
      const legacy = legacySceneId ? (rollJobs.legacyByScene.get(legacySceneId) ?? []) : []
      if (own.length === 0 && legacy.length === 0) return EMPTY_SCENE_STATE
      const merged = [...own, ...legacy].sort((a, b) => b.createdAt - a.createdAt)
      return summarizeRollJobs(merged)
    },
    [rollJobs],
  )

  const previewByGroup = useMemo(() => new Map(rollPreviews.map((preview) => [
    'rollId' in preview ? `roll:${preview.rollId}` : `scene:${preview.sceneId}`,
    preview,
  ])), [rollPreviews])

  const previewForRoll = (rollId: string, legacySceneId?: string) => {
    const recent = stateForRoll(rollId, legacySceneId).versions[0]
    const byRoll = previewByGroup.get(`roll:${rollId}`)
    const byScene = legacySceneId ? previewByGroup.get(`scene:${legacySceneId}`) : undefined
    const stored = byScene && (!byRoll || byScene.createdAt > byRoll.createdAt) ? byScene : byRoll
    return stored && (!recent || stored.createdAt > recent.createdAt) ? stored : recent
  }

  return { providers, providersLoaded, defaultProvider, jobsLoaded, stateForShot, stateForScene, stateForRoll, previewForRoll, createJob, checkPreflight, refresh }
}
