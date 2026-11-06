import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useVideoGenJobs } from '../src/videogen/useVideoGenJobs.js'
import type { VideoGenJobDto } from '../src/videogen/api.js'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const PROVIDERS = {
  providers: [
    {
      id: 'seedance',
      capabilities: {
        modes: ['text_to_video', 'image_to_video'],
        aspectRatios: ['16:9', '9:16'],
        durationRange: [4, 15],
        resolutions: ['480p', '720p', '1080p'],
        maxFrames: 2,
        frameInput: 'url',
        supports: {
          seed: true,
          negativePrompt: false,
          watermark: true,
          audio: true,
          cameraFixed: true,
          lastFrame: true,
        },
        execution: 'async',
      },
    },
  ],
  defaultProvider: 'seedance',
}

function job(over: Partial<VideoGenJobDto>): VideoGenJobDto {
  return {
    id: 'vidjob_x',
    dramaId: 'ws',
    provider: 'seedance',
    model: null,
    status: 'running',
    request: {
      prompt: 'p',
      mode: 'image_to_video',
      aspectRatio: '16:9',
      durationSec: 5,
      resolution: '720p',
      shotId: 'shot_1',
    },
    assetIds: null,
    error: null,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  }
}

/** Fake fetch routing the three endpoints; `jobsList` is re-read per call. */
function fakeApi(jobsList: () => VideoGenJobDto[]) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    calls.push({ url: u, init: init ?? {} })
    if (u.endsWith('/providers')) return json(PROVIDERS)
    if (u.includes('/jobs?')) return json({ jobs: jobsList() })
    if (init?.method === 'POST') {
      const request = init.body ? (JSON.parse(String(init.body)) as VideoGenJobDto['request']) : undefined
      return json({ job: job({ id: 'vidjob_new', ...(request ? { request } : {}) }) })
    }
    throw new Error(`unexpected request: ${u}`)
  }) as unknown as typeof fetch
  return { fetchFn, calls }
}

const config = (fetchFn: typeof fetch) => ({ baseUrl: '/api', dramaId: 'ws', fetchFn })

describe('useVideoGenJobs', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  test('null config stays inert: no fetches, empty state, createJob rejects', async () => {
    const { fetchFn, calls } = fakeApi(() => [])
    const { result } = renderHook(() => useVideoGenJobs(null))
    await act(async () => {})
    expect(calls).toHaveLength(0)
    expect(result.current.providers).toEqual([])
    expect(result.current.stateForShot('shot_1')).toEqual({
      activeJob: null,
      videoAssetId: null,
      failedJob: null,
      latestComposedPrompt: null,
    })
    await expect(result.current.createJob({ prompt: 'x' })).rejects.toThrow('not configured')
    void fetchFn
  })

  test('loads providers and indexes jobs per shot', async () => {
    const jobs = [
      job({ id: 'j_run', createdAt: 30 }), // running on shot_1
      job({ id: 'j_ok', status: 'succeeded', assetIds: ['asset_v1'], createdAt: 20 }),
      job({
        id: 'j_other',
        status: 'succeeded',
        assetIds: ['asset_other'],
        createdAt: 10,
        request: { ...job({}).request, shotId: 'shot_2' },
      }),
    ]
    const { fetchFn } = fakeApi(() => jobs)
    const { result } = renderHook(() => useVideoGenJobs(config(fetchFn)))
    await act(async () => {})

    expect(result.current.providers.map((p) => p.id)).toEqual(['seedance'])
    expect(result.current.defaultProvider).toBe('seedance')
    // shot_1: running wins for activeJob; the succeeded job still gives the video.
    expect(result.current.stateForShot('shot_1')).toEqual({
      activeJob: expect.objectContaining({ id: 'j_run' }),
      videoAssetId: 'asset_v1',
      failedJob: null,
      latestComposedPrompt: null,
    })
    expect(result.current.stateForShot('shot_2').videoAssetId).toBe('asset_other')
    expect(result.current.stateForShot('shot_3')).toEqual({
      activeJob: null,
      videoAssetId: null,
      failedJob: null,
      latestComposedPrompt: null,
    })
  })

  test('a failed job surfaces only when newer than the last success', async () => {
    const jobs = [
      // shot_1: failure (t=30) newer than the success (t=20) → surfaced.
      job({ id: 'j_fail', status: 'failed', error: { code: 'PROVIDER_ERROR', message: 'boom' }, createdAt: 30 }),
      job({ id: 'j_ok', status: 'succeeded', assetIds: ['asset_v1'], createdAt: 20 }),
      // shot_2: failure (t=5) older than the success (t=10) → stale, hidden.
      job({
        id: 'j_ok2',
        status: 'succeeded',
        assetIds: ['asset_v2'],
        createdAt: 10,
        request: { ...job({}).request, shotId: 'shot_2' },
      }),
      job({
        id: 'j_fail2',
        status: 'failed',
        error: { code: 'PROVIDER_ERROR', message: 'old' },
        createdAt: 5,
        request: { ...job({}).request, shotId: 'shot_2' },
      }),
    ]
    const { fetchFn } = fakeApi(() => jobs)
    const { result } = renderHook(() => useVideoGenJobs(config(fetchFn)))
    await act(async () => {})

    expect(result.current.stateForShot('shot_1').failedJob?.id).toBe('j_fail')
    expect(result.current.stateForShot('shot_2').failedJob).toBeNull()
  })

  test('polls every 2s while a job is running and stops at the terminal state', async () => {
    let current = [job({ id: 'j_run' })]
    const { fetchFn, calls } = fakeApi(() => current)
    const { result } = renderHook(() => useVideoGenJobs(config(fetchFn)))
    await act(async () => {})
    const listCalls = () => calls.filter((c) => c.url.includes('/jobs?')).length
    expect(listCalls()).toBe(1)

    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(listCalls()).toBe(2)

    // Job finishes; the next poll applies the terminal state…
    current = [job({ id: 'j_run', status: 'succeeded', assetIds: ['asset_v1'] })]
    await act(async () => {
      vi.advanceTimersByTime(2000)
    })
    expect(result.current.stateForShot('shot_1').videoAssetId).toBe('asset_v1')
    expect(listCalls()).toBe(3)

    // …and polling stops.
    await act(async () => {
      vi.advanceTimersByTime(6000)
    })
    expect(listCalls()).toBe(3)
  })

  test('createJob posts and the new job is immediately visible per shot', async () => {
    const { fetchFn, calls } = fakeApi(() => [])
    const { result } = renderHook(() => useVideoGenJobs(config(fetchFn)))
    await act(async () => {})
    expect(result.current.stateForShot('shot_1').activeJob).toBeNull()

    let created: VideoGenJobDto | undefined
    await act(async () => {
      created = await result.current.createJob({
        prompt: '推镜头：旧描述',
        mode: 'image_to_video',
        shotId: 'shot_1',
        firstFrameAssetId: 'asset_1',
      })
    })
    expect(created?.id).toBe('vidjob_new')
    const post = calls.find((c) => c.init.method === 'POST')
    expect(post?.url).toBe('/api/dramas/ws/video-gen/jobs')
    expect(result.current.stateForShot('shot_1').activeJob?.id).toBe('vidjob_new')
  })

  test('createJob with agent:true posts to agent-jobs and indexes the returned job', async () => {
    const { fetchFn, calls } = fakeApi(() => [])
    const { result } = renderHook(() => useVideoGenJobs(config(fetchFn)))
    await act(async () => {})

    await act(async () => {
      await result.current.createJob({
        prompt: '按整卷内容动态选参考',
        sceneId: 'scene_1',
        rollId: 'roll_1',
      }, { agent: true })
    })
    const post = calls.find((call) => call.init.method === 'POST')
    expect(post?.url).toBe('/api/dramas/ws/video-gen/agent-jobs')
    expect(result.current.stateForRoll('roll_1').activeJob?.id).toBe('vidjob_new')
  })

  test('latestComposedPrompt comes from the latest succeeded job', async () => {
    const jobs = [
      job({
        id: 'j_ok_new',
        status: 'succeeded',
        assetIds: ['asset_v2'],
        createdAt: 20,
        request: { ...job({}).request, composedPrompt: '场景:会议室\n内容:她摔下文件', composerEngine: 'minimax-chat' },
      }),
      job({
        id: 'j_ok_old',
        status: 'succeeded',
        assetIds: ['asset_v1'],
        createdAt: 10,
        request: { ...job({}).request, composedPrompt: '旧的提示词' },
      }),
    ]
    const { fetchFn } = fakeApi(() => jobs)
    const { result } = renderHook(() => useVideoGenJobs(config(fetchFn)))
    await act(async () => {})
    expect(result.current.stateForShot('shot_1').latestComposedPrompt).toBe(
      '场景:会议室\n内容:她摔下文件',
    )
  })

  test('stateForRoll groups by rollId; legacy sceneId jobs surface on the first roll only', async () => {
    const rollRequest = (rollId: string, sceneId: string) => {
      const { shotId: _shotId, ...rest } = job({}).request
      return { ...rest, sceneId, rollId }
    }
    const legacyRequest = (sceneId: string) => {
      const { shotId: _shotId, ...rest } = job({}).request
      return { ...rest, sceneId }
    }
    const jobs = [
      // 新 job:带 rollId,按卷分组。
      job({
        id: 'j_roll_b',
        status: 'succeeded',
        assetIds: ['asset_rb'],
        createdAt: 40,
        request: rollRequest('proll_b', 'scene_1'),
      }),
      job({
        id: 'j_roll_a',
        status: 'succeeded',
        assetIds: ['asset_ra'],
        lastFrameAssetId: 'asset_lf_a',
        createdAt: 30,
        request: rollRequest('proll_a', 'scene_1'),
      }),
      // 旧 job:无 rollId,归到该场第一卷(proll_a)。
      job({
        id: 'j_legacy',
        status: 'succeeded',
        assetIds: ['asset_legacy'],
        lastFrameAssetId: 'asset_lf',
        createdAt: 20,
        request: legacyRequest('scene_1'),
      }),
    ]
    const { fetchFn } = fakeApi(() => jobs)
    const { result } = renderHook(() => useVideoGenJobs(config(fetchFn)))
    await act(async () => {})

    // 第一卷:自己的 job + 旧 sceneId job(新的在前)。
    const first = result.current.stateForRoll('proll_a', 'scene_1')
    expect(first.versions.map((v) => v.jobId)).toEqual(['j_roll_a', 'j_legacy'])
    // 尾帧接力源 = 最新成功 job 的尾帧(j_roll_a,不是更旧的 legacy)。
    expect(first.latestLastFrameAssetId).toBe('asset_lf_a')

    // 第二卷(非首卷)不传 legacySceneId:只有自己的 job,不吃旧 job。
    const second = result.current.stateForRoll('proll_b')
    expect(second.versions.map((v) => v.jobId)).toEqual(['j_roll_b'])
    expect(result.current.stateForRoll('proll_empty').versions).toEqual([])

    // stateForScene 保持兼容:整场合并(新旧 job 都在)。
    expect(result.current.stateForScene('scene_1').versions.map((v) => v.jobId)).toEqual([
      'j_roll_b',
      'j_roll_a',
      'j_legacy',
    ])
  })
})
