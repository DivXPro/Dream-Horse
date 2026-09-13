import { describe, expect, test } from 'vitest'
import { createVeoProvider } from '../src/videogen/providers/veo.js'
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
    prompt: 'cinematic shot of a lighthouse at dawn',
    mode: 'text_to_video',
    aspectRatio: '16:9',
    durationSec: 6,
    resolution: '720p',
    options: {},
    ...overrides,
  }
}

describe('veo provider (Gemini long-running operations)', () => {
  test('submit posts predictLongRunning and returns operation name as pending', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ name: 'models/veo-3.1-generate-preview/operations/op123' }))
    const p = createVeoProvider({ apiKey: 'g', fetchFn })
    const result = await p.generate(baseRequest())
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'models/veo-3.1-generate-preview/operations/op123' })
    expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/veo-3.1-generate-preview:predictLongRunning')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['x-goog-api-key']).toBe('g')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.instances[0].prompt).toBe('cinematic shot of a lighthouse at dawn')
    expect(body.instances[0].image).toBeUndefined()
    expect(body.parameters).toMatchObject({ aspectRatio: '16:9', resolution: '720p', durationSeconds: '6' })
  })

  test('i2v first frame travels as base64 inlineData with personGeneration', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ name: 'models/m/operations/o' }))
    const p = createVeoProvider({ apiKey: 'g', fetchFn })
    const frame = { mimeType: 'image/png', data: Buffer.from('frame-bytes') }
    await p.generate(baseRequest({ mode: 'image_to_video', firstFrame: frame, seed: 42 }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.instances[0].image).toEqual({
      inlineData: { mimeType: 'image/png', data: frame.data.toString('base64') },
    })
    expect(body.parameters.personGeneration).toBe('allow_adult')
    expect(body.parameters.seed).toBe(42)
  })

  test('1080p forces durationSeconds 8', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ name: 'models/m/operations/o' }))
    const p = createVeoProvider({ apiKey: 'g', fetchFn })
    await p.generate(baseRequest({ resolution: '1080p', durationSec: 4 }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.parameters.resolution).toBe('1080p')
    expect(body.parameters.durationSeconds).toBe('8')
  })

  test('duration snaps to nearest of 4/6/8', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ name: 'models/m/operations/o' }))
    const p = createVeoProvider({ apiKey: 'g', fetchFn })
    await p.generate(baseRequest({ durationSec: 5 }))
    expect(JSON.parse(String(calls[0]!.init.body)).parameters.durationSeconds).toBe('6')
  })

  test('checkTask: not done stays pending', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ name: 'models/m/operations/o', done: false }))
    const p = createVeoProvider({ apiKey: 'g', fetchFn })
    const result = await p.checkTask('models/m/operations/o')
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'models/m/operations/o' })
    expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/m/operations/o')
  })

  test('checkTask: done downloads the video uri with the api key', async () => {
    const video = Buffer.from([5, 6, 7])
    const { fetchFn, calls } = fakeFetch((url) => {
      if (url.includes('/operations/')) {
        return okJson({
          done: true,
          response: {
            generateVideoResponse: {
              generatedSamples: [{ video: { uri: 'https://generativelanguage.googleapis.com/upload/v1beta/files/abc:download?alt=media' } }],
            },
          },
        })
      }
      return new Response(new Uint8Array(video), { status: 200, headers: { 'content-type': 'video/mp4' } })
    })
    const p = createVeoProvider({ apiKey: 'g', fetchFn })
    const result = await p.checkTask('models/m/operations/o')
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') expect(result.videos[0]!.data).toEqual(video)
    const download = calls[1]!
    expect(download.url).toContain('files/abc:download')
    expect((download.init.headers as Record<string, string>)['x-goog-api-key']).toBe('g')
  })

  test('checkTask: operation error throws PROVIDER_ERROR', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ done: true, error: { code: 400, message: 'content policy' } }))
    const p = createVeoProvider({ apiKey: 'g', fetchFn })
    await expect(p.checkTask('models/m/operations/o')).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('content policy') })
  })
})
