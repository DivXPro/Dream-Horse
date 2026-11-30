import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { ImageGenJobDto, ImageGenModelDefaults } from './api.js'
import { useImageGenJobs } from './useImageGenJobs.js'

afterEach(cleanup)

const CONFIG = { baseUrl: '', dramaId: 'dreamloom' }

/** 一个已完成(同步 provider 在 POST 内就跑完)的任务——回归场景本体。 */
const succeededJob: ImageGenJobDto = {
  id: 'imgjob_done',
  dramaId: CONFIG.dramaId,
  provider: 'minimax',
  model: null,
  status: 'succeeded',
  request: {
    prompt: 'prompt',
    mode: 'text_to_image',
    size: { width: 1024, height: 1024 },
    targetAssetType: 'character_avatar',
    referenceAssetIds: [],
    n: 1,
    options: {},
    refId: 'character_001',
  },
  assetIds: ['asset_1'],
  error: null,
  createdAt: 1,
  updatedAt: 2,
}

function mockFetch(impl: (url: string, init?: RequestInit) => Promise<{ status: number; json: unknown }>) {
  const calls: { url: string; init?: RequestInit | undefined }[] = []
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    const r = await impl(url, init)
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'Content-Type': 'application/json' } })
  })
  return { fetchFn, calls }
}

const BODY = {
  prompt: 'prompt',
  targetAssetType: 'character_avatar' as const,
  refId: 'character_001',
}

test('exposes generation and edit image model defaults when the catalog advertises them', async () => {
  const modelDefaults: ImageGenModelDefaults = {
    generation: { provider: 'openai', model: 'portrait' },
    edit: { provider: 'seedream', model: 'illustration' },
  }
  const { fetchFn } = mockFetch(async (url) => ({
    status: 200,
    json: url.endsWith('/providers')
      ? { providers: [], defaultProvider: null, modelDefaults }
      : { jobs: [] },
  }))
  const { result } = renderHook(() => useImageGenJobs({ ...CONFIG, fetchFn }))
  expect(result.current.modelDefaults).toEqual({})
  await waitFor(() => expect(result.current.modelDefaults).toEqual(modelDefaults))
})

describe('useImageGenJobs optimistic createJob', () => {
  test('shows a running job while the POST is in flight, even when the response is already terminal', async () => {
    let resolvePost!: (value: { status: number; json: unknown }) => void
    const { fetchFn, calls } = mockFetch((url, init) => {
      if (url.includes('/providers')) return Promise.resolve({ status: 200, json: { providers: [], defaultProvider: null } })
      if (url.includes('/jobs?')) {
        return Promise.resolve({ status: 200, json: { jobs: [] } })
      }
      // POST /agent-jobs:挂起,由测试决定何时返回「已完成的同步型任务」
      if (url.endsWith('/image-gen/agent-jobs') && init?.method === 'POST') {
        return new Promise((res) => {
          resolvePost = () => res({ status: 200, json: { job: succeededJob } })
        })
      }
      return Promise.reject(new Error(`unexpected request: ${url}`))
    })

    const { result } = renderHook(() => useImageGenJobs({ ...CONFIG, fetchFn }))
    await waitFor(() => expect(result.current.stateForRef('character_001').activeJob).toBeNull())

    let pending!: Promise<ImageGenJobDto>
    await act(async () => {
      pending = result.current.createJob(BODY)
    })
    // 提交在途:占位任务驱动 activeJob(进度条)立即出现
    await waitFor(() => {
      const state = result.current.stateForRef('character_001')
      expect(state.activeJob).not.toBeNull()
      expect(state.activeJob!.id.startsWith('optimistic-')).toBe(true)
    })

    resolvePost({ status: 200, json: { job: succeededJob } })
    const job = await pending
    expect(job.id).toBe('imgjob_done')
    // 生图入口默认走 Agent 模式:POST 必须打到 /agent-jobs。
    expect(calls.some((c) => c.url.endsWith('/image-gen/agent-jobs') && c.init?.method === 'POST')).toBe(true)
    // POST 返回后:占位被真实任务替换,activeJob 清空、成功资产可见
    await waitFor(() => {
      const state = result.current.stateForRef('character_001')
      expect(state.activeJob).toBeNull()
      expect(state.assetId).toBe('asset_1')
    })
  })

  test('poll during the POST in-flight keeps the optimistic entry (no flicker)', async () => {
    let resolvePost!: (value: { status: number; json: unknown }) => void
    let listCount = 0
    const { fetchFn } = mockFetch((url, init) => {
      if (url.includes('/providers')) return Promise.resolve({ status: 200, json: { providers: [], defaultProvider: null } })
      if (url.includes('/jobs?')) {
        listCount += 1
        return Promise.resolve({ status: 200, json: { jobs: [] } })
      }
      if (url.endsWith('/image-gen/agent-jobs') && init?.method === 'POST') {
        return new Promise((res) => {
          resolvePost = () => res({ status: 200, json: { job: succeededJob } })
        })
      }
      return Promise.reject(new Error(`unexpected request: ${url}`))
    })

    const { result } = renderHook(() => useImageGenJobs({ ...CONFIG, fetchFn }))
    await waitFor(() => expect(result.current.stateForRef('character_001').activeJob).toBeNull())

    let pending!: Promise<ImageGenJobDto>
    await act(async () => {
      pending = result.current.createJob(BODY)
    })
    await waitFor(() => expect(result.current.stateForRef('character_001').activeJob).not.toBeNull())

    // 轮询(POST 在途时 hasRunning=true 会触发)不得抹掉占位
    await result.current.refresh()
    expect(result.current.stateForRef('character_001').activeJob).not.toBeNull()
    expect(listCount).toBeGreaterThan(0)

    resolvePost({ status: 200, json: { job: succeededJob } })
    await pending
    await waitFor(() => expect(result.current.stateForRef('character_001').activeJob).toBeNull())
  })

  test('agent:false uses the plain jobs endpoint without changing optimistic state', async () => {
    const { fetchFn, calls } = mockFetch((url) => {
      if (url.includes('/providers')) return Promise.resolve({ status: 200, json: { providers: [], defaultProvider: null } })
      if (url.includes('/jobs?')) return Promise.resolve({ status: 200, json: { jobs: [] } })
      if (url.endsWith('/image-gen/jobs')) return Promise.resolve({ status: 200, json: { job: succeededJob } })
      return Promise.reject(new Error(`unexpected request: ${url}`))
    })
    const { result } = renderHook(() => useImageGenJobs({ ...CONFIG, fetchFn }))
    await waitFor(() => expect(result.current.stateForRef('character_001').activeJob).toBeNull())

    await act(async () => {
      await result.current.createJob(BODY, { agent: false })
    })
    expect(calls.some((call) => call.url.endsWith('/image-gen/jobs') && call.init?.method === 'POST')).toBe(true)
    expect(calls.some((call) => call.url.endsWith('/image-gen/agent-jobs'))).toBe(false)
    expect(result.current.stateForRef('character_001').assetId).toBe('asset_1')
  })

  test('reads the drama content language at submission time', async () => {
    const { fetchFn, calls } = mockFetch((url) => {
      if (url.includes('/providers')) return Promise.resolve({ status: 200, json: { providers: [], defaultProvider: null } })
      if (url.includes('/jobs?')) return Promise.resolve({ status: 200, json: { jobs: [] } })
      if (url.endsWith('/image-gen/agent-jobs')) return Promise.resolve({ status: 200, json: { job: succeededJob } })
      return Promise.reject(new Error(`unexpected request: ${url}`))
    })
    const contentLanguage = vi.fn(() => 'en' as const)
    const { result } = renderHook(() => useImageGenJobs({ ...CONFIG, fetchFn, contentLanguage }))
    await waitFor(() => expect(result.current.stateForRef('character_001').activeJob).toBeNull())
    await act(async () => {
      await result.current.createJob(BODY)
    })
    const post = calls.find((call) => call.url.endsWith('/image-gen/agent-jobs'))
    expect(JSON.parse(String(post?.init?.body))).toMatchObject({ ...BODY, contentLanguage: 'en' })
    expect(contentLanguage).toHaveBeenCalledOnce()
  })

  test('failed POST removes the optimistic entry and rethrows', async () => {
    const { fetchFn } = mockFetch((url) => {
      if (url.includes('/providers')) return Promise.resolve({ status: 200, json: { providers: [], defaultProvider: null } })
      if (url.includes('/jobs?')) return Promise.resolve({ status: 200, json: { jobs: [] } })
      if (url.endsWith('/image-gen/agent-jobs')) return Promise.resolve({ status: 500, json: { message: 'boom' } })
      return Promise.reject(new Error(`unexpected request: ${url}`))
    })

    const { result } = renderHook(() => useImageGenJobs({ ...CONFIG, fetchFn }))
    await waitFor(() => expect(result.current.stateForRef('character_001').activeJob).toBeNull())

    await expect(result.current.createJob(BODY)).rejects.toThrow()
  })
})
