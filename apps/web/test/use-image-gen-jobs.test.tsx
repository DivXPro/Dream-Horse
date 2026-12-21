import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useImageGenJobs } from '../src/imagegen/useImageGenJobs.js'
import type { ImageGenJobDto } from '../src/imagegen/api.js'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const PROVIDERS = {
  providers: [
    {
      id: 'seedream',
      capabilities: {
        modes: ['text_to_image', 'image_to_image'],
        sizeHandling: 'arbitrary',
        maxReferences: 4,
        supports: { seed: true, negativePrompt: false, watermark: true, mask: false, series: false },
        execution: 'async',
      },
    },
  ],
  defaultProvider: 'seedream',
}

function job(over: Partial<ImageGenJobDto>): ImageGenJobDto {
  return {
    id: 'imgjob_x',
    dramaId: 'ws',
    provider: 'seedream',
    model: null,
    status: 'running',
    request: {
      prompt: 'p',
      mode: 'text_to_image',
      size: { width: 1024, height: 1024 },
      targetAssetType: 'character_avatar',
      referenceAssetIds: [],
      n: 1,
      options: {},
      refId: 'character_001',
    },
    assetIds: null,
    error: null,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  }
}

/** Fake fetch routing the three endpoints; `jobsList` is re-read per call. */
function fakeApi(jobsList: () => ImageGenJobDto[]) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    calls.push({ url: u, init: init ?? {} })
    if (u.endsWith('/providers')) return json(PROVIDERS)
    if (u.includes('/jobs?')) return json({ jobs: jobsList() })
    if (init?.method === 'POST') return json({ job: job({ id: 'imgjob_new' }) })
    throw new Error(`unexpected request: ${u}`)
  }) as unknown as typeof fetch
  return { fetchFn, calls }
}

const config = (fetchFn: typeof fetch) => ({ baseUrl: '/api', dramaId: 'ws', fetchFn })

describe('useImageGenJobs', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('null config stays inert: no fetches, empty state, createJob rejects', async () => {
    const { fetchFn, calls } = fakeApi(() => [])
    const { result } = renderHook(() => useImageGenJobs(null))
    await act(async () => {})
    expect(calls).toHaveLength(0)
    expect(result.current.providers).toEqual([])
    expect(result.current.stateForRef('character_001')).toEqual({
      activeJob: null,
      assetId: null,
      succeededJobId: null,
      failedJob: null,
    })
    await expect(
      result.current.createJob({ prompt: 'x', targetAssetType: 'character_avatar' }),
    ).rejects.toThrow('not configured')
    void fetchFn
  })

  test('loads providers and indexes jobs per refId', async () => {
    const jobs = [
      job({ id: 'j_run', createdAt: 30 }), // running on character_001
      job({ id: 'j_ok', status: 'succeeded', assetIds: ['asset_i1'], createdAt: 20 }),
      job({
        id: 'j_other',
        status: 'succeeded',
        assetIds: ['asset_other'],
        createdAt: 10,
        request: { ...job({}).request, refId: 'set_001', targetAssetType: 'set_image' },
      }),
    ]
    const { fetchFn } = fakeApi(() => jobs)
    const { result } = renderHook(() => useImageGenJobs(config(fetchFn)))
    await act(async () => {})

    expect(result.current.providers.map((p) => p.id)).toEqual(['seedream'])
    expect(result.current.defaultProvider).toBe('seedream')
    // character_001: running wins for activeJob; the succeeded job gives the asset.
    expect(result.current.stateForRef('character_001')).toEqual({
      activeJob: expect.objectContaining({ id: 'j_run' }),
      assetId: 'asset_i1',
      succeededJobId: 'j_ok',
      failedJob: null,
      externalFailure: false,
    })
    expect(result.current.stateForRef('set_001')).toEqual({
      activeJob: null,
      assetId: 'asset_other',
      succeededJobId: 'j_other',
      failedJob: null,
      externalFailure: false,
    })
  })

  test('a failure newer than the last success surfaces; older failures stay hidden', async () => {
    const stale = [
      job({ id: 'j_fail_old', status: 'failed', error: { code: 'X', message: 'bad' }, createdAt: 10 }),
      job({ id: 'j_ok', status: 'succeeded', assetIds: ['asset_i1'], createdAt: 20 }),
    ]
    const fresh = [
      job({ id: 'j_ok', status: 'succeeded', assetIds: ['asset_i1'], createdAt: 20 }),
      job({ id: 'j_fail_new', status: 'failed', error: { code: 'X', message: 'bad' }, createdAt: 30 }),
    ]
    let list = stale
    const { fetchFn } = fakeApi(() => list)
    const { result, rerender } = renderHook(() => useImageGenJobs(config(fetchFn)))
    await act(async () => {})
    expect(result.current.stateForRef('character_001').failedJob).toBeNull()

    // Swap in the fresh-failure list and force a refresh.
    list = fresh
    await act(async () => {
      await result.current.refresh()
    })
    rerender()
    expect(result.current.stateForRef('character_001').failedJob?.id).toBe('j_fail_new')
  })

  test('polls while a job is running and stops once everything settles', async () => {
    let list = [job({ id: 'j_run' })]
    const { fetchFn, calls } = fakeApi(() => list)
    const { result } = renderHook(() => useImageGenJobs(config(fetchFn)))
    await act(async () => {})
    const baseline = calls.filter((c) => c.url.includes('/jobs?')).length
    expect(baseline).toBe(1)

    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(calls.filter((c) => c.url.includes('/jobs?')).length).toBe(2)

    list = [job({ id: 'j_run', status: 'succeeded', assetIds: ['asset_done'] })]
    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(result.current.stateForRef('character_001').assetId).toBe('asset_done')
    const settled = calls.filter((c) => c.url.includes('/jobs?')).length
    await act(async () => {
      vi.advanceTimersByTime(6000)
    })
    // No running jobs left → polling stops.
    expect(calls.filter((c) => c.url.includes('/jobs?')).length).toBe(settled)
  })

  test('createJob posts the body and the new job is indexed immediately', async () => {
    const { fetchFn, calls } = fakeApi(() => [])
    const { result } = renderHook(() => useImageGenJobs(config(fetchFn)))
    await act(async () => {})

    let created!: ImageGenJobDto
    await act(async () => {
      created = await result.current.createJob({
        prompt: '码头堪景',
        targetAssetType: 'set_image',
        refId: 'set_001',
      })
    })
    expect(created.id).toBe('imgjob_new')
    const post = calls.find((c) => c.init.method === 'POST')
    expect(JSON.parse(String(post?.init.body))).toMatchObject({
      prompt: '码头堪景',
      targetAssetType: 'set_image',
      refId: 'set_001',
    })
    // The POST response carries request.refId from the factory default — the
    // new job is indexed under it without waiting for a refresh.
    expect(result.current.stateForRef('character_001').activeJob?.id).toBe('imgjob_new')
  })

  test('jobs without a refId are not indexed', async () => {
    const noRef = job({ id: 'j_noref' })
    delete (noRef.request as Partial<typeof noRef.request>).refId
    const { fetchFn } = fakeApi(() => [noRef])
    const { result } = renderHook(() => useImageGenJobs(config(fetchFn)))
    await act(async () => {})
    expect(result.current.stateForRef('character_001').activeJob).toBeNull()
    expect(result.current.stateForRef('anything').activeJob).toBeNull()
  })
})
