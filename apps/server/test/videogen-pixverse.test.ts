import { describe, expect, test } from 'vitest'
import { createPixVerseProvider } from '../src/videogen/providers/pixverse.js'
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
    prompt: '海面日落',
    mode: 'text_to_video',
    aspectRatio: '16:9',
    durationSec: 5,
    resolution: '1080p',
    options: {},
    ...overrides,
  }
}

describe('pixverse v7 video provider', () => {
  test('text-to-video posts aspect ratio, quality, audio and seed', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ ErrCode: 0, Resp: { video_id: 101 } }))
    const provider = createPixVerseProvider({ apiKey: 'px-key', fetchFn })
    const result = await provider.generate(baseRequest({ durationSec: 60, seed: 9, options: { audio: false } }))
    expect(result).toEqual({ kind: 'pending', providerTaskId: '101' })
    expect(calls[0]!.url).toBe('https://app-api.pixverse.ai/openapi/v2/video/text/generate')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['api-key']).toBe('px-key')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      model: 'v7',
      prompt: '海面日落',
      duration: 60,
      quality: '1080p',
      generate_audio_switch: false,
      seed: 9,
      aspect_ratio: '16:9',
    })
  })

  test('image-to-video uses the img endpoint without aspect_ratio', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ ErrCode: 0, Resp: { video_id: '202' } }))
    const provider = createPixVerseProvider({ apiKey: 'k', fetchFn })
    await provider.generate(baseRequest({
      mode: 'image_to_video',
      frameUrls: { first: 'https://cdn.example/first.png' },
    }))
    expect(calls[0]!.url).toBe('https://app-api.pixverse.ai/openapi/v2/video/img/generate')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.img_url).toBe('https://cdn.example/first.png')
    expect(body.aspect_ratio).toBeUndefined()
  })

  test('first and last frames route to the transition endpoint', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ ErrCode: 0, Resp: { video_id: 303 } }))
    const provider = createPixVerseProvider({ apiKey: 'k', fetchFn })
    await provider.generate(baseRequest({
      mode: 'image_to_video',
      frameUrls: { first: 'https://cdn.example/first.png', last: 'https://cdn.example/last.png' },
    }))
    expect(calls[0]!.url).toBe('https://app-api.pixverse.ai/openapi/v2/video/transition/generate')
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      first_frame_img_url: 'https://cdn.example/first.png',
      last_frame_img_url: 'https://cdn.example/last.png',
    })
  })

  test('rejects non-public ports, overlong URLs and image mode without a first frame', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ ErrCode: 0, Resp: { video_id: 1 } }))
    const provider = createPixVerseProvider({ apiKey: 'k', fetchFn })
    await expect(provider.generate(baseRequest({
      mode: 'image_to_video',
      frameUrls: { first: 'http://localhost:3000/first.png' },
    }))).rejects.toMatchObject({ message: expect.stringContaining('port 80 or 443') })
    await expect(provider.generate(baseRequest({
      mode: 'image_to_video',
      frameUrls: { first: `https://cdn.example/${'a'.repeat(2050)}.png` },
    }))).rejects.toMatchObject({ message: expect.stringContaining('exceeds 2048 bytes') })
    await expect(provider.generate(baseRequest({ mode: 'image_to_video' }))).rejects.toMatchObject({
      message: expect.stringContaining('requires a public first-frame URL'),
    })
  })

  test('submit surfaces ErrCode failures', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ ErrCode: 1001, ErrMsg: 'invalid api key' }))
    const provider = createPixVerseProvider({ apiKey: 'k', fetchFn })
    await expect(provider.generate(baseRequest())).rejects.toMatchObject({
      code: 'PROVIDER_ERROR', message: expect.stringContaining('invalid api key'),
    })
  })

  test('checkTask maps status 5 to pending, 1 to completed download and 7 to failure', async () => {
    const video = Buffer.from([7, 8, 9])
    const success = fakeFetch((url) => {
      if (url.includes('/openapi/v2/video/result/42')) {
        return okJson({ ErrCode: 0, Resp: { status: 1, url: 'https://cdn.example/v.mp4', duration: 5 } })
      }
      return new Response(new Uint8Array(video), { status: 200, headers: { 'content-type': 'video/mp4' } })
    })
    const provider = createPixVerseProvider({ apiKey: 'k', fetchFn: success.fetchFn })
    const result = await provider.checkTask('42')
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.videos[0]).toMatchObject({ data: video, mimeType: 'video/mp4', durationMs: 5000 })
    }
    expect(success.calls[0]!.url).toBe('https://app-api.pixverse.ai/openapi/v2/video/result/42')

    const pending = createPixVerseProvider({
      apiKey: 'k', fetchFn: fakeFetch(() => okJson({ ErrCode: 0, Resp: { status: 5 } })).fetchFn,
    })
    await expect(pending.checkTask('42')).resolves.toEqual({ kind: 'pending', providerTaskId: '42' })
    const failed = createPixVerseProvider({
      apiKey: 'k', fetchFn: fakeFetch(() => okJson({ ErrCode: 0, Resp: { status: 7 }, ErrMsg: 'nsfw' })).fetchFn,
    })
    await expect(failed.checkTask('42')).rejects.toMatchObject({
      code: 'PROVIDER_ERROR', message: expect.stringContaining('status 7'),
    })
  })
})
