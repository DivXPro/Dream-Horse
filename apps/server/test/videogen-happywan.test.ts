import { describe, expect, test } from 'vitest'
import { createHappyWanProvider } from '../src/videogen/providers/happywan.js'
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

const frame = (text: string) => ({ mimeType: 'image/png', data: Buffer.from(text) })

function baseRequest(overrides: Partial<VideoGenRequest> = {}): VideoGenRequest {
  return {
    prompt: '海浪拍打礁石',
    mode: 'text_to_video',
    aspectRatio: '16:9',
    durationSec: 5,
    resolution: '1080p',
    options: {},
    ...overrides,
  }
}

const BASE = 'https://ws-1.cn-beijing.maas.aliyuncs.com'

describe('happywan video provider (dashscope async)', () => {
  test('text-to-video posts to the workspace base with async header', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 't-1', task_status: 'PENDING' } }))
    const provider = createHappyWanProvider({ apiKey: 'sk', baseUrl: BASE, fetchFn })
    const result = await provider.generate(baseRequest({ durationSec: 30 }))
    expect(result).toEqual({ kind: 'pending', providerTaskId: 't-1' })
    expect(calls[0]!.url).toBe(`${BASE}/api/v1/services/aigc/video-generation/video-synthesis`)
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer sk')
    expect(headers['x-dashscope-async']).toBe('enable')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      model: 'happywan',
      input: { prompt: '海浪拍打礁石' },
      parameters: {
        reference_task_type: 'auto',
        resolution: '1080P',
        ratio: '16:9',
        duration: 30,
        audio: true,
        watermark: false,
      },
    })
  })

  test('reference materials use reference mode, media types and legend labels', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 't-2' } }))
    const provider = createHappyWanProvider({ apiKey: 'sk', baseUrl: BASE, fetchFn })
    await provider.generate(baseRequest({
      referenceImages: [frame('img')],
      referenceImageLabels: ['角色「林萧」形象图'],
      referenceVideos: [{ url: 'https://cdn.example/v.mp4', label: '参考视频 1', role: 'feature' }],
      referenceAudios: [{ mimeType: 'audio/mpeg', data: Buffer.from('aud'), label: '参考音频 1' }],
    }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.parameters.reference_task_type).toBe('reference')
    expect(body.input.media).toEqual([
      { type: 'reference_image', url: `data:image/png;base64,${Buffer.from('img').toString('base64')}` },
      { type: 'reference_video', url: 'https://cdn.example/v.mp4' },
      { type: 'reference_audio', url: `data:audio/mpeg;base64,${Buffer.from('aud').toString('base64')}` },
    ])
    expect(body.input.prompt).toContain('图1=角色「林萧」形象图')
    expect(body.input.prompt).toContain('视频1=参考视频 1')
    expect(body.input.prompt).toContain('音频1=参考音频 1')
  })

  test('first/last frames cannot be mixed with reference materials', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ output: { task_id: 't-3' } }))
    const provider = createHappyWanProvider({ apiKey: 'sk', baseUrl: BASE, fetchFn })
    await expect(provider.generate(baseRequest({
      mode: 'image_to_video',
      firstFrame: frame('f'),
      referenceImages: [frame('r')],
    }))).rejects.toMatchObject({ message: expect.stringContaining('does not allow first/last frames') })
  })

  test('extend accepts only reference videos and edit forces adaptive ratio with duration -1', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 't-4' } }))
    const provider = createHappyWanProvider({ apiKey: 'sk', baseUrl: BASE, fetchFn })
    await provider.generate(baseRequest({
      mode: 'image_to_video',
      videoOperation: 'extend',
      referenceVideos: [{ url: 'https://cdn.example/v.mp4', role: 'feature' }],
    }))
    const extend = JSON.parse(String(calls[0]!.init.body))
    expect(extend.parameters).toMatchObject({ reference_task_type: 'extend', ratio: 'adaptive', duration: 5 })
    expect(extend.input.media).toEqual([{ type: 'reference_video', url: 'https://cdn.example/v.mp4' }])

    await expect(provider.generate(baseRequest({
      mode: 'image_to_video',
      videoOperation: 'extend',
      referenceVideos: [{ url: 'https://cdn.example/v.mp4', role: 'feature' }],
      referenceAudios: [{ url: 'https://cdn.example/a.mp3' }],
    }))).rejects.toMatchObject({ message: expect.stringContaining('extend accepts only a reference video') })

    await provider.generate(baseRequest({
      mode: 'image_to_video',
      videoOperation: 'edit',
      durationSec: 12,
      referenceVideos: [{ url: 'https://cdn.example/v.mp4', role: 'edit' }],
    }))
    const edit = JSON.parse(String(calls[1]!.init.body))
    expect(edit.parameters).toMatchObject({ reference_task_type: 'edit', ratio: 'adaptive', duration: -1 })
  })

  test('prime exposes 4K while base caps at 1080P', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ output: { task_id: 't-5' } }))
    const provider = createHappyWanProvider({ apiKey: 'sk', baseUrl: BASE, fetchFn })
    expect(provider.capabilitiesFor?.('happywan')).toMatchObject({
      resolutions: ['480p', '720p', '1080p'], durationRange: [2, 45],
    })
    expect(provider.capabilitiesFor?.('happywan-prime')).toMatchObject({
      resolutions: ['480p', '720p', '1080p', '4k'],
    })
    await provider.generate(baseRequest({ model: 'happywan-prime', resolution: '4k' }))
    expect(JSON.parse(String(calls[0]!.init.body)).parameters.resolution).toBe('4K')
    await provider.generate(baseRequest({ resolution: '480p' }))
    expect(JSON.parse(String(calls[1]!.init.body)).parameters.resolution).toBe('480P')
  })

  test('checkTask polls and downloads video_url, and throws on failure', async () => {
    const video = Buffer.from([4, 5, 6])
    const { fetchFn, calls } = fakeFetch((url) => {
      if (url.includes('/api/v1/tasks/t-1')) {
        return okJson({
          output: { task_id: 't-1', task_status: 'SUCCEEDED', video_url: 'https://cdn.example/v.mp4' },
          usage: { output_video_duration: 5 },
        })
      }
      return new Response(new Uint8Array(video), { status: 200, headers: { 'content-type': 'video/mp4' } })
    })
    const provider = createHappyWanProvider({ apiKey: 'sk', baseUrl: BASE, fetchFn })
    const result = await provider.checkTask('t-1')
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.videos[0]).toMatchObject({ data: video, mimeType: 'video/mp4', durationMs: 5000 })
    }
    expect(calls[0]!.url).toBe(`${BASE}/api/v1/tasks/t-1`)

    const failed = createHappyWanProvider({
      apiKey: 'sk',
      baseUrl: BASE,
      fetchFn: fakeFetch(() => okJson({ output: { task_status: 'FAILED', code: 'InvalidParameter', message: 'bad' } })).fetchFn,
    })
    await expect(failed.checkTask('t-2')).rejects.toMatchObject({
      code: 'PROVIDER_ERROR', message: expect.stringContaining('InvalidParameter'),
    })
    const pending = createHappyWanProvider({
      apiKey: 'sk',
      baseUrl: BASE,
      fetchFn: fakeFetch(() => okJson({ output: { task_status: 'RUNNING' } })).fetchFn,
    })
    await expect(pending.checkTask('t-3')).resolves.toEqual({ kind: 'pending', providerTaskId: 't-3' })
  })
})
