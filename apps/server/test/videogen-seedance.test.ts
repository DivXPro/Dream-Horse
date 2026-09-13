import { describe, expect, test } from 'vitest'
import { createSeedanceVideoProvider } from '../src/videogen/providers/seedance.js'
import type { VideoGenRequest } from '../src/videogen/types.js'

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

const okJson = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })

function baseRequest(overrides: Partial<VideoGenRequest> = {}): VideoGenRequest {
  return {
    prompt: '海鸥掠过黄昏的海面',
    mode: 'text_to_video',
    aspectRatio: '16:9',
    durationSec: 5,
    resolution: '720p',
    options: {},
    ...overrides,
  }
}

describe('seedance video provider (ark tasks)', () => {
  test('submit posts content/tasks and returns pending with id', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'cgt-123' }))
    const p = createSeedanceVideoProvider({ apiKey: 'ark', fetchFn })
    const result = await p.generate(baseRequest())
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'cgt-123' })
    expect(calls[0]!.url).toBe('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer ark')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body).toMatchObject({
      model: 'doubao-seedance-2-5-260628',
      ratio: '16:9',
      duration: 5,
      resolution: '720p',
      generate_audio: false,
      watermark: false,
      camera_fixed: false,
    })
    expect(body.content[0]).toEqual({ type: 'text', text: '海鸥掠过黄昏的海面' })
    expect(body.seed).toBeUndefined()
  })

  test('i2v first/last frames travel as image_url content items with roles', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'cgt-1' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        mode: 'image_to_video',
        firstFrame: { mimeType: 'image/png', data: Buffer.from('f') },
        lastFrame: { mimeType: 'image/png', data: Buffer.from('l') },
        frameUrls: { first: 'https://my.host/assets/a1', last: 'https://my.host/assets/a2' },
        seed: 11,
        options: { audio: true, cameraFixed: true },
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.content).toHaveLength(3)
    expect(body.content[1]).toEqual({ type: 'image_url', image_url: { url: 'https://my.host/assets/a1' }, role: 'first_frame' })
    expect(body.content[2]).toEqual({ type: 'image_url', image_url: { url: 'https://my.host/assets/a2' }, role: 'last_frame' })
    expect(body.seed).toBe(11)
    expect(body.generate_audio).toBe(true)
    expect(body.camera_fixed).toBe(true)
  })

  test('frames without URLs error naming VIDEO_GEN_PUBLIC_BASE_URL', async () => {
    const { fetchFn } = fakeFetch(() => okJson({}))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await expect(
      p.generate(baseRequest({ mode: 'image_to_video', firstFrame: { mimeType: 'image/png', data: Buffer.from('f') } })),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('VIDEO_GEN_PUBLIC_BASE_URL') })
  })

  test('duration clamps to 4..15', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'x' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ durationSec: 60 }))
    expect(JSON.parse(String(calls[0]!.init.body)).duration).toBe(15)
  })

  test('checkTask: running stays pending', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ status: 'running' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask('cgt-123')
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'cgt-123' })
    expect(calls[0]!.url).toBe('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/cgt-123')
  })

  test('checkTask: succeeded downloads video_url immediately', async () => {
    const video = Buffer.from([9, 8, 7])
    const { fetchFn } = fakeFetch((url) => {
      if (url.includes('/tasks/')) {
        return okJson({ status: 'succeeded', content: { video_url: 'https://cdn.example/v.mp4' }, usage: { duration: 5 } })
      }
      return new Response(new Uint8Array(video), { status: 200, headers: { 'content-type': 'video/mp4' } })
    })
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask('cgt-123')
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.videos[0]!.data).toEqual(video)
      expect(result.videos[0]!.mimeType).toBe('video/mp4')
      expect(result.videos[0]!.durationMs).toBe(5000)
    }
  })

  test('checkTask: failed throws PROVIDER_ERROR with provider message', async () => {
    const { fetchFn } = fakeFetch(() =>
      okJson({ status: 'failed', error: { code: 'InvalidParameter', message: 'bad prompt' } }),
    )
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await expect(p.checkTask('x')).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('bad prompt') })
  })

  test('submit failure includes provider error message', async () => {
    const { fetchFn } = fakeFetch(() =>
      new Response(JSON.stringify({ error: { code: 'AuthenticationError', message: 'bad key' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await expect(p.generate(baseRequest())).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('bad key') })
  })
})
