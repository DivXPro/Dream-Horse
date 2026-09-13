import { describe, expect, test } from 'vitest'
import { createKlingVideoProvider } from '../src/videogen/providers/kling.js'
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
    prompt: '雨夜码头，镜头缓慢推近',
    mode: 'text_to_video',
    aspectRatio: '16:9',
    durationSec: 5,
    resolution: '1080p',
    options: {},
    ...overrides,
  }
}

describe('kling video provider (百炼 async)', () => {
  test('submit posts video-synthesis task and returns pending with task_id', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 'task_v1' } }))
    const p = createKlingVideoProvider({ apiKey: 'sk-x', fetchFn })
    const result = await p.generate(baseRequest())
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'task_v1' })
    expect(calls[0]!.url).toBe('https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['x-dashscope-async']).toBe('enable')
    expect(headers['authorization']).toBe('Bearer sk-x')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.model).toBe('kling/kling-v3-video-generation')
    expect(body.input.prompt).toBe('雨夜码头，镜头缓慢推近')
    expect(body.input.media).toBeUndefined()
    expect(body.parameters).toMatchObject({ mode: 'pro', aspect_ratio: '16:9', duration: 5, watermark: false, audio: false })
  })

  test('i2v frames travel as media items with URL', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 't' } }))
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        mode: 'image_to_video',
        firstFrame: { mimeType: 'image/png', data: Buffer.from('f') },
        lastFrame: { mimeType: 'image/png', data: Buffer.from('l') },
        frameUrls: { first: 'https://my.host/assets/a1', last: 'https://my.host/assets/a2' },
        options: { negativePrompt: '模糊' },
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.input.media).toEqual([
      { type: 'first_frame', url: 'https://my.host/assets/a1' },
      { type: 'last_frame', url: 'https://my.host/assets/a2' },
    ])
    expect(body.input.negative_prompt).toBe('模糊')
  })

  test('turbo model drops negative_prompt and last_frame', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 't' } }))
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        model: 'kling/kling-v3-turbo-video-generation',
        mode: 'image_to_video',
        firstFrame: { mimeType: 'image/png', data: Buffer.from('f') },
        lastFrame: { mimeType: 'image/png', data: Buffer.from('l') },
        frameUrls: { first: 'https://my.host/a1', last: 'https://my.host/a2' },
        options: { negativePrompt: 'x' },
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.input.media).toEqual([{ type: 'first_frame', url: 'https://my.host/a1' }])
    expect(body.input.negative_prompt).toBeUndefined()
    expect(body.parameters.audio).toBe(true) // turbo forces audio on
  })

  test('frames without URLs error naming VIDEO_GEN_PUBLIC_BASE_URL', async () => {
    const { fetchFn } = fakeFetch(() => okJson({}))
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await expect(
      p.generate(baseRequest({ mode: 'image_to_video', firstFrame: { mimeType: 'image/png', data: Buffer.from('f') } })),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('VIDEO_GEN_PUBLIC_BASE_URL') })
  })

  test('resolution snaps to std/pro/4k and ratio to 3 options', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 't' } }))
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ resolution: '720p', aspectRatio: '21:9' }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.parameters.mode).toBe('std')
    expect(body.parameters.aspect_ratio).toBe('16:9')
  })

  test('checkTask: RUNNING stays pending', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_status: 'RUNNING' } }))
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask('task_v1')
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'task_v1' })
    expect(calls[0]!.url).toBe('https://dashscope.aliyuncs.com/api/v1/tasks/task_v1')
  })

  test('checkTask: SUCCEEDED downloads output.video_url immediately', async () => {
    const video = Buffer.from([1, 2, 3, 4])
    const { fetchFn } = fakeFetch((url) => {
      if (url.includes('/api/v1/tasks/')) {
        return okJson({ output: { task_status: 'SUCCEEDED', video_url: 'https://results.example/v.mp4', usage: { duration: 5 } } })
      }
      return new Response(new Uint8Array(video), { status: 200, headers: { 'content-type': 'video/mp4' } })
    })
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask('task_v1')
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.videos[0]!.data).toEqual(video)
      expect(result.videos[0]!.mimeType).toBe('video/mp4')
      expect(result.videos[0]!.durationMs).toBe(5000)
    }
  })

  test('checkTask: FAILED throws with provider message', async () => {
    const { fetchFn } = fakeFetch(() =>
      okJson({ output: { task_status: 'FAILED' }, code: 'InvalidParameter', message: 'bad prompt' }),
    )
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await expect(p.checkTask('t')).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('bad prompt') })
  })
})
