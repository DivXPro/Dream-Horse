import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { characterLookJobRefId } from '@dreamloom/script-core'
import type { CharacterLookImageCommand, DramaContentLanguage, EntityImageJobCommand, Set, SetImageKind } from '@dreamloom/script-core'
import { UiError } from '@/i18n/ui-error.js'
import {
  createAgentJob,
  createCharacterLookJob,
  createEntityImageJob,
  createImageJob,
  isThreeViewImageBinding,
  listImageGenProviders,
  type CreateImageJobBody,
  type ImageGenJobDto,
  type ImageGenModelDefaults,
  type ImageGenProviderDto,
} from './api.js'
import { createImageJobStore, ImageJobStoreContext, isActiveImageJob, OPTIMISTIC_IMAGE_JOB_PREFIX, useImageJobSnapshot } from './imageJobStore.js'
import { waitForImageJob } from './waitForImageJob.js'

/** Views rendered outside the workspace bridge still support local submissions. */
const POLL_MS = 2000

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
  /** Failures from another client appear per card without opening a modal. */
  externalFailure?: boolean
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

export type CreateImageJobOptions = {
  agent?: boolean
  beforeSubmit?: () => Promise<void>
  prepareBody?: ((body: CreateImageJobBody) => Promise<CreateImageJobBody>) | undefined
}

type BeforeSubmit = () => Promise<void> | undefined

/** View-specific submission and lookup over the workspace's shared image jobs. */
export function useImageGenJobs(config: ImageGenClientConfig | null) {
  const [providers, setProviders] = useState<ImageGenProviderDto[]>([])
  const [defaultProvider, setDefaultProvider] = useState<string | null>(null)
  const [modelDefaults, setModelDefaults] = useState<ImageGenModelDefaults>({})
  const shared = useContext(ImageJobStoreContext)
  const baseUrl = config?.baseUrl
  const dramaId = config?.dramaId
  const fetchFn = config?.fetchFn ?? fetch
  const store = useMemo(() => {
    if (baseUrl === undefined || !dramaId) return null
    return shared?.dramaId === dramaId ? shared : createImageJobStore({ baseUrl, dramaId, fetchFn })
  }, [baseUrl, dramaId, fetchFn, shared])
  const jobs = useImageJobSnapshot(store)
  const configRef = useRef(config)
  configRef.current = config

  const refresh = useCallback(async () => {
    await store?.refresh()
  }, [store])

  // Initial load: provider capabilities (dialog options) + the job list.
  useEffect(() => {
    if (baseUrl === undefined || !dramaId) return
    if (store && store !== shared) void refresh()
    let cancelled = false
    void (async () => {
      try {
        const advertised = await listImageGenProviders(baseUrl, dramaId, fetchFn)
        if (cancelled) return
        setProviders(advertised.providers)
        setDefaultProvider(advertised.defaultProvider)
        setModelDefaults(advertised.modelDefaults ?? {})
      } catch {
        // No providers advertised — the entry points render disabled.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [baseUrl, dramaId, fetchFn, refresh, shared, store])

  // Poll only while something can still advance.
  const hasActive = store !== shared && jobs.some(isActiveImageJob)
  useEffect(() => {
    if (!hasActive) return
    const timer = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(timer)
  }, [hasActive, refresh])

  const trackSubmission = useCallback(async (
    request: Pick<ImageGenJobDto['request'], 'refId'>,
    submit: (config: ImageGenClientConfig) => Promise<ImageGenJobDto>,
  ): Promise<ImageGenJobDto> => {
    const c = configRef.current
    if (!c || !store) throw new Error('image generation is not configured')
    // 同步执行的 provider(minimax 等)在 POST 内跑完整个生成,返回时任务已
    // 是终态——没有占位的话 activeJob 恒为空,进度条一次都渲染不出来(用
    // 户看到「点了没反应,刷新后图才出现」)。先插一个本地 running 占位驱
    // 动进度条与按钮禁用;POST 返回后用真实任务替换,失败则撤掉占位。
    const optimistic: ImageGenJobDto = {
      id: `${OPTIMISTIC_IMAGE_JOB_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      dramaId: c.dramaId,
      provider: '',
      model: null,
      status: 'running',
      request: request as ImageGenJobDto['request'],
      assetIds: null,
      error: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    store.put(optimistic)
    try {
      const job = await submit(c)
      store.put(job, optimistic.id)
      return job
    } catch (err) {
      store.remove(optimistic.id)
      throw err
    }
  }, [store])

  const createJob = useCallback((body: CreateImageJobBody, options?: CreateImageJobOptions) =>
    trackSubmission(body, async (c) => {
      if (options?.beforeSubmit) await options.beforeSubmit()
      const preparedBody = options?.prepareBody ? await options.prepareBody(body) : body
      const submit = options?.agent === false ? createImageJob : createAgentJob
      const contentLanguage = preparedBody.contentLanguage ?? c.contentLanguage?.()
      return submit(
        c.baseUrl,
        c.dramaId,
        contentLanguage ? { ...preparedBody, contentLanguage } : preparedBody,
        c.fetchFn ?? fetch,
      )
    }), [trackSubmission])

  const createLookJob = useCallback((command: CharacterLookImageCommand, beforeSubmit?: BeforeSubmit) =>
    trackSubmission({ refId: characterLookJobRefId(command.characterId) }, async (c) => {
      await beforeSubmit?.()
      const contentLanguage = c.contentLanguage?.()
      return createCharacterLookJob(
        c.baseUrl,
        c.dramaId,
        contentLanguage ? { ...command, contentLanguage } : command,
        c.fetchFn ?? fetch,
      )
    }), [trackSubmission])

  const createEntityJob = useCallback((command: EntityImageJobCommand, beforeSubmit?: BeforeSubmit) =>
    trackSubmission({ refId: command.entityId }, async (c) => {
      await beforeSubmit?.()
      const contentLanguage = c.contentLanguage?.()
      return createEntityImageJob(
        c.baseUrl,
        c.dramaId,
        contentLanguage ? { ...command, contentLanguage } : command,
        c.fetchFn ?? fetch,
      )
    }), [trackSubmission])

  const createSetJob = useCallback(async (
    set: Pick<Set, 'id' | 'topViewAssetId'>, kind: SetImageKind, beforeSubmit?: BeforeSubmit,
  ) => {
    if (kind === 'scout' || (kind === 'multi_view' && set.topViewAssetId !== undefined)) {
      return createEntityJob({ entityId: set.id, kind }, beforeSubmit)
    }
    const c = configRef.current
    if (!c) throw new Error('image generation is not configured')
    const topViewJob = await createEntityJob({ entityId: set.id, kind: 'top_view' }, beforeSubmit)
    const completed = await waitForImageJob(c, topViewJob)
    if (!completed.assetIds?.[0]) throw new UiError('script.mentionCard.topViewNoAsset')
    if (kind === 'top_view') return completed
    return createEntityJob({ entityId: set.id, kind: 'multi_view', topViewJobId: completed.id }, beforeSubmit)
  }, [createEntityJob])

  // Jobs arrive newest-first; group by refId and pick the meaningful ones.
  const byRef = useMemo(() => {
    const grouped = new Map<string, ImageGenJobDto[]>()
    for (const job of jobs) {
      const binding = job.request?.binding
      const refId = binding?.entity === 'character' && binding.field !== 'avatarAssetId'
        ? characterLookJobRefId(binding.entityId)
        : (binding?.entityId ?? job.request?.refId)
      if (!refId) continue
      const list = grouped.get(refId)
      if (list) list.push(job)
      else grouped.set(refId, [job])
    }
    const map = new Map<string, RefImageState>()
    for (const [refId, list] of grouped) {
      const activeJob = list.find(isActiveImageJob) ?? null
      const succeeded = list.find((job) => job.status === 'succeeded' && job.assetIds?.length)
      const slotOf = (job: ImageGenJobDto) => {
        const binding = job.request?.binding
        if (binding?.entity === 'character' && binding.field !== 'avatarAssetId') {
          return isThreeViewImageBinding(binding) ? 'three_view' : 'reference'
        }
        return binding && 'field' in binding ? binding.field : undefined
      }
      const recovered = new Set<string | undefined>()
      let failedJob: ImageGenJobDto | null = null
      for (const job of list) {
        if (job.status === 'succeeded' && job.assetIds?.length) recovered.add(slotOf(job))
        if (job.status === 'failed' && !recovered.has(slotOf(job))) {
          failedJob = job
          break
        }
      }
      map.set(refId, {
        activeJob,
        assetId: succeeded?.assetIds?.[0] ?? null,
        succeededJobId: succeeded?.id ?? null,
        failedJob,
        externalFailure: failedJob !== null && store === shared && !store?.ownsSubmission(failedJob.id),
      })
    }
    return map
  }, [jobs, shared, store])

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
    modelDefaults,
    capabilitiesReady,
    maxReferences,
    stateForRef,
    createJob,
    createLookJob,
    createEntityJob,
    createSetJob,
    refresh,
  }
}
