import { describe, expect, test } from 'vitest'
import { createMiniMaxVideoProvider } from '../src/videogen/providers/minimax.js'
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
    prompt: '霓虹雨夜中的追逐镜头',
    mode: 'text_to_video',
    aspectRatio: '16:9',
    durationSec: 6,
    resolution: '720p',
    options: {},
    ...overrides,
  }
}

describe('minimax video provider (v2)', () => {
  test('submit posts /v2/video_generation and returns pending with task_id', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ task_id: '424010985738629' }))
    const p = createMiniMaxVideoProvider({ apiKey: 'mm', fetchFn })
    const result = await p.generate(baseRequest())
    expect(result).toEqual({ kind: 'pending', providerTaskId: '424010985738629' })
    expect(calls[0]!.url).toBe('https://api.minimax.io/v2/video_generation')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer mm')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body).toMatchObject({ model: 'MiniMax-H3', resolution: '768P', duration: 6, ratio: '16:9' })
    expect(body.content[0]).toEqual({ type: 'text', text: '霓虹雨夜中的追逐镜头' })
  })

  test('i2v frames travel as content image_url items; ratio goes adaptive', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ task_id: 't' }))
    const p = createMiniMaxVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        mode: 'image_to_video',
        aspectRatio: '9:16',
        firstFrame: { mimeType: 'image/png', data: Buffer.from('f') },
        frameUrls: { first: 'https://my.host/assets/a1' },
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.content[1]).toEqual({ type: 'image_url', url: 'https://my.host/assets/a1', role: 'first_frame' })
    expect(body.ratio).toBe('adaptive')
  })

  test('frames without URLs error naming VIDEO_GEN_PUBLIC_BASE_URL', async () => {
    const { fetchFn } = fakeFetch(() => okJson({}))
    const p = createMiniMaxVideoProvider({ apiKey: 'k', fetchFn })
    await expect(
      p.generate(baseRequest({ mode: 'image_to_video', firstFrame: { mimeType: 'image/png', data: Buffer.from('f') } })),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('VIDEO_GEN_PUBLIC_BASE_URL') })
  })

  test('resolution maps to 480P/768P/2K and duration clamps 4..15', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ task_id: 't' }))
    const p = createMiniMaxVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ resolution: '1080p', durationSec: 30 }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.resolution).toBe('2K')
    expect(body.duration).toBe(15)
  })

  test('submits H3 reference images, video and audio with distinct content roles', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ task_id: 't' }))
    const provider = createMiniMaxVideoProvider({ apiKey: 'k', fetchFn })
    await provider.generate(baseRequest({
      resolution: '2k',
      aspectRatio: 'adaptive',
      options: { audio: false },
      referenceImageUrls: ['https://assets.example/look.png'],
      referenceVideos: [{ role: 'feature', url: 'https://assets.example/action.mp4' }],
      referenceAudios: [{ url: 'https://assets.example/voice.wav' }],
    }))
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      model: 'MiniMax-H3',
      duration: 6,
      resolution: '2K',
      ratio: 'adaptive',
      generate_audio: false,
      content: [
        { type: 'text', text: '霓虹雨夜中的追逐镜头' },
        { type: 'image_url', role: 'reference_image', url: 'https://assets.example/look.png' },
        { type: 'video_url', role: 'reference_video', url: 'https://assets.example/action.mp4' },
        { type: 'audio_url', role: 'reference_audio', url: 'https://assets.example/voice.wav' },
      ],
    })
  })

  test('reports a missing last-frame URL even when the first-frame URL is present', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ task_id: 't' }))
    const provider = createMiniMaxVideoProvider({ apiKey: 'k', fetchFn })
    const frame = { mimeType: 'image/png', data: Buffer.from('f') }
    await expect(provider.generate(baseRequest({
      mode: 'image_to_video',
      firstFrame: frame,
      lastFrame: frame,
      frameUrls: { first: 'https://assets.example/first.png' },
    }))).rejects.toMatchObject({ code: 'PROVIDER_ERROR' })
    expect(calls).toHaveLength(0)
  })

  test('checkTask: running stays pending', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ task: { id: 't', status: 'running' } }))
    const p = createMiniMaxVideoProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask('t')
    expect(result).toEqual({ kind: 'pending', providerTaskId: 't' })
    expect(calls[0]!.url).toBe('https://api.minimax.io/v2/query/video_generation/t')
  })

  test('checkTask: succeeded downloads task.content.url immediately', async () => {
    const video = Buffer.from([3, 1, 4])
    const { fetchFn } = fakeFetch((url) => {
      if (url.includes('/v2/query/')) {
        return okJson({ task: { id: 't', status: 'succeeded', content: { url: 'https://files.example/v.mp4' }, duration: 6 } })
      }
      return new Response(new Uint8Array(video), { status: 200, headers: { 'content-type': 'video/mp4' } })
    })
    const p = createMiniMaxVideoProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask('t')
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.videos[0]!.data).toEqual(video)
      expect(result.videos[0]!.durationMs).toBe(6000)
    }
  })

  test('checkTask: failed throws with task error message', async () => {
    const { fetchFn } = fakeFetch(() =>
      okJson({ task: { id: 't', status: 'failed', error: { code: '1026', message: 'sensitive content' } } }),
    )
    const p = createMiniMaxVideoProvider({ apiKey: 'k', fetchFn })
    await expect(p.checkTask('t')).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('sensitive content') })
  })
})
