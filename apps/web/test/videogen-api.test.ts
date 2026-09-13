import { describe, expect, test } from 'vitest'
import {
  createVideoJob,
  getVideoJob,
  listVideoGenProviders,
  listVideoJobs,
  VideoGenApiError,
} from '../src/videogen/api.js'

type Call = { url: string; init: RequestInit }

function fakeFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: Call[] = []
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const u = String(url)
    calls.push({ url: u, init: init ?? {} })
    return handler(u, init ?? {})
  }) as unknown as typeof fetch
  return { fetchFn, calls }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

describe('video-gen api client', () => {
  test('createVideoJob POSTs to the workspace video-gen jobs route', async () => {
    const job = { id: 'vidjob_1', status: 'running', request: { shotId: 'shot_1' } }
    const { fetchFn, calls } = fakeFetch((url) => {
      expect(url).toBe('/api/workspaces/workspace_dreamloom/video-gen/jobs')
      return json({ job })
    })
    const result = await createVideoJob(
      '/api',
      'workspace_dreamloom',
      {
        prompt: '推镜头：旧描述',
        mode: 'image_to_video',
        shotId: 'shot_1',
        firstFrameAssetId: 'asset_1',
        durationSec: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        provider: 'seedance',
      },
      fetchFn,
    )
    expect(result).toEqual(job)
    expect(calls[0]!.init.method).toBe('POST')
    expect(calls[0]!.init.headers).toEqual({ 'content-type': 'application/json' })
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      shotId: 'shot_1',
      firstFrameAssetId: 'asset_1',
      provider: 'seedance',
    })
  })

  test('listVideoJobs hits the list route with the limit query', async () => {
    const { fetchFn, calls } = fakeFetch(() => json({ jobs: [] }))
    const jobs = await listVideoJobs('/api/', 'ws 1', 50, fetchFn)
    expect(jobs).toEqual([])
    // trailing slash on baseUrl is trimmed; workspaceId is path-encoded
    expect(calls[0]!.url).toBe('/api/workspaces/ws%201/video-gen/jobs?limit=50')
    expect(calls[0]!.init.method).toBe('GET')
    expect(calls[0]!.init.body).toBeUndefined()
  })

  test('getVideoJob fetches a single job by id', async () => {
    const { fetchFn, calls } = fakeFetch(() => json({ job: { id: 'vidjob_9' } }))
    const job = await getVideoJob('/api', 'ws', 'vidjob_9', fetchFn)
    expect(job.id).toBe('vidjob_9')
    expect(calls[0]!.url).toBe('/api/workspaces/ws/video-gen/jobs/vidjob_9')
  })

  test('listVideoGenProviders returns providers and the default', async () => {
    const payload = {
      providers: [{ id: 'seedance', capabilities: { aspectRatios: ['16:9'] } }],
      defaultProvider: 'seedance',
    }
    const { fetchFn, calls } = fakeFetch(() => json(payload))
    const result = await listVideoGenProviders('/api', 'ws', fetchFn)
    expect(result).toEqual(payload)
    expect(calls[0]!.url).toBe('/api/workspaces/ws/video-gen/providers')
  })

  test('error envelopes surface code, message and status', async () => {
    const { fetchFn } = fakeFetch(() =>
      json({ error: { code: 'PROVIDER_NOT_CONFIGURED', message: 'no provider' } }, 400),
    )
    const err = await createVideoJob('/api', 'ws', { prompt: 'x' }, fetchFn).catch((e) => e)
    expect(err).toBeInstanceOf(VideoGenApiError)
    expect(err).toMatchObject({ code: 'PROVIDER_NOT_CONFIGURED', message: 'no provider', status: 400 })
  })

  test('non-envelope failures fall back to a generic code', async () => {
    const { fetchFn } = fakeFetch(() => new Response('oops', { status: 502 }))
    const err = await listVideoJobs('/api', 'ws', 100, fetchFn).catch((e) => e)
    expect(err).toBeInstanceOf(VideoGenApiError)
    expect(err.code).toBe('HTTP_ERROR')
    expect(err.status).toBe(502)
  })
})
