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

describe('Google video provider', () => {
  test('submits a background Omni interaction even when a saved Veo model is requested', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'v1_op123', status: 'in_progress' }))
    const p = createVeoProvider({ apiKey: 'g', fetchFn })
    const result = await p.generate(baseRequest({ model: 'veo-3.1-generate-preview' }))
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'v1_op123' })
    expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['x-goog-api-key']).toBe('g')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body).toMatchObject({
      model: 'gemini-omni-1.2-flash',
      input: 'cinematic shot of a lighthouse at dawn',
      background: true,
      response_format: { type: 'video', aspect_ratio: '16:9', resolution: '720p', duration: '6s', delivery: 'uri' },
    })
  })

  test('first and last frames travel as ordered image blocks at the requested duration', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'v1_op123', status: 'in_progress' }))
    const p = createVeoProvider({ apiKey: 'g', fetchFn })
    const firstFrame = { mimeType: 'image/png', data: Buffer.from('first') }
    const lastFrame = { mimeType: 'image/jpeg', data: Buffer.from('last') }
    await p.generate(baseRequest({ mode: 'image_to_video', firstFrame, lastFrame, resolution: '1080p', durationSec: 5 }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.input).toEqual([
      { type: 'image', mime_type: 'image/png', data: firstFrame.data.toString('base64') },
      { type: 'image', mime_type: 'image/jpeg', data: lastFrame.data.toString('base64') },
      { type: 'text', text: expect.stringContaining('first and last frames') },
    ])
    expect(body.response_format).toMatchObject({ resolution: '1080p', duration: '5s' })
  })

  test('polls an Omni interaction until the model output includes the video', async () => {
    const video = Buffer.from('mp4')
    let status = 'in_progress'
    const { fetchFn, calls } = fakeFetch(() => okJson({
      status,
      steps: [{ type: 'model_output', content: [{ type: 'video', data: video.toString('base64') }] }],
    }))
    const provider = createVeoProvider({ apiKey: 'g', fetchFn })
    await expect(provider.checkTask('v1_123')).resolves.toEqual({ kind: 'pending', providerTaskId: 'v1_123' })
    status = 'completed'
    await expect(provider.checkTask('v1_123')).resolves.toEqual({
      kind: 'completed', videos: [{ data: video, mimeType: 'video/mp4' }],
    })
    expect(calls[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions/v1_123')
  })

  test('surfaces asynchronous Omni errors', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ status: 'failed', errors: [{ message: 'quota exhausted' }] }))
    const provider = createVeoProvider({ apiKey: 'g', fetchFn })
    await expect(provider.checkTask('v1_123')).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('quota exhausted') })
  })

  test('waits for a completed Omni file and downloads it without forwarding credentials to storage', async () => {
    let state = 'PROCESSING'
    const uri = 'https://generativelanguage.googleapis.com/v1beta/files/sample:download?alt=media'
    const storage = 'https://storage.googleapis.com/example/signed.mp4'
    const { fetchFn, calls } = fakeFetch((url) => {
      if (url.endsWith('/interactions/v1_123')) return okJson({
        status: 'completed',
        steps: [{ type: 'model_output', content: [{ type: 'video', uri }] }],
      })
      if (url.endsWith('/files/sample')) return okJson({ state })
      if (url === uri) return new Response(null, { status: 302, headers: { location: storage } })
      return new Response('mp4')
    })
    const provider = createVeoProvider({ apiKey: 'g', fetchFn })
    await expect(provider.checkTask('v1_123')).resolves.toEqual({ kind: 'pending', providerTaskId: 'v1_123' })
    state = 'ACTIVE'
    await expect(provider.checkTask('v1_123')).resolves.toMatchObject({ kind: 'completed' })
    expect(calls.at(-1)?.url).toBe(storage)
    expect(new Headers(calls.at(-1)?.init.headers).has('x-goog-api-key')).toBe(false)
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
