import { describe, expect, test } from 'vitest'
import { createRunwayProvider } from '../src/videogen/providers/runway.js'
import { RUNWAY_VIDEO_MODELS } from '../src/videogen/models.js'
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
    prompt: '海面日落，镜头缓慢横移',
    mode: 'text_to_video',
    aspectRatio: '16:9',
    durationSec: 5,
    resolution: '720p',
    options: {},
    ...overrides,
  }
}

describe('runway video provider', () => {
  test('text-to-video posts to /v1/text_to_video with bearer auth and version header', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'task-1' }))
    const provider = createRunwayProvider({ apiKey: 'rw-key', fetchFn })
    const result = await provider.generate(baseRequest({ seed: 7 }))
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'task-1' })
    expect(calls[0]!.url).toBe('https://api.dev.runwayml.com/v1/text_to_video')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer rw-key')
    expect(headers['x-runway-version']).toBe('2024-11-06')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      model: 'gen4.5',
      promptText: '海面日落，镜头缓慢横移',
      ratio: '1280:720',
      duration: 5,
      seed: 7,
    })
  })

  test('gen4.5 rejects a last frame and maps I2V ratios', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'task-2' }))
    const provider = createRunwayProvider({ apiKey: 'k', fetchFn })
    await expect(provider.generate(baseRequest({
      mode: 'image_to_video',
      firstFrame: frame('first'),
      lastFrame: frame('last'),
    }))).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('only a first frame') })

    await provider.generate(baseRequest({
      mode: 'image_to_video',
      aspectRatio: '4:3',
      firstFrame: frame('first'),
    }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.model).toBe('gen4.5')
    expect(body.ratio).toBe('1104:832')
    expect(body.promptImage).toEqual([
      { uri: `data:image/png;base64,${Buffer.from('first').toString('base64')}`, position: 'first' },
    ])
  })

  test('seedance 2.5 exposes 4–30s, 4K and reference materials with Runway legend syntax', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'task-3' }))
    const provider = createRunwayProvider({ apiKey: 'k', fetchFn })
    expect(provider.capabilitiesFor?.('seedance2_5')).toMatchObject({
      durationRange: [4, 30],
      resolutions: ['480p', '720p', '1080p', '4k'],
      maxReferenceImages: 30,
      maxReferenceVideos: 10,
      maxReferenceAudios: 10,
    })
    await provider.generate(baseRequest({
      model: 'seedance2_5',
      resolution: '4k',
      durationSec: 30,
      aspectRatio: 'adaptive',
      referenceImages: [frame('img')],
      referenceImageLabels: ['角色「林萧」形象图'],
      referenceVideos: [{ url: 'https://cdn.example/v.mp4', label: '参考视频', role: 'feature' }],
      referenceAudios: [{ url: 'https://cdn.example/a.mp3', label: '参考音频' }],
    }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.model).toBe('seedance2_5')
    expect(body.ratio).toBe('3840:2160')
    expect(body.duration).toBe(30)
    expect(body.audio).toBe(true)
    expect(body.references).toEqual([
      { uri: `data:image/png;base64,${Buffer.from('img').toString('base64')}` },
    ])
    expect(body.referenceVideos).toEqual([{ type: 'video', uri: 'https://cdn.example/v.mp4' }])
    expect(body.referenceAudio).toEqual([{ type: 'audio', uri: 'https://cdn.example/a.mp3' }])
    expect(body.promptText).toContain('@Image 1=角色「林萧」形象图')
    expect(body.promptText).toContain('@Video 1=参考视频')
    expect(body.promptText).toContain('@Audio 1=参考音频')
  })

  test('seedance 2.0 / 2.0 Fast / 2.0 Mini follow the OpenAPI model list', () => {
    const provider = createRunwayProvider({ apiKey: 'k', fetchFn: fakeFetch(() => okJson({ id: 'x' })).fetchFn })
    const ids = RUNWAY_VIDEO_MODELS.map(({ id }) => id)
    expect(ids).toEqual([
      'gen4.5', 'seedance2_5', 'seedance2_5_flash', 'seedance2', 'seedance2_fast', 'seedance2_mini',
      'happywan', 'happywan_prime', 'kling_4_5', 'pixverse_v7',
    ])
    expect(ids).not.toContain('seedance2_6')
    expect(provider.capabilitiesFor?.('seedance2')).toMatchObject({
      durationRange: [4, 15], resolutions: ['480p', '720p', '1080p', '4k'], maxReferenceImages: 9,
    })
    for (const id of ['seedance2_fast', 'seedance2_mini']) {
      expect(provider.capabilitiesFor?.(id)).toMatchObject({
        durationRange: [4, 15], resolutions: ['480p', '720p'], maxReferenceImages: 9,
      })
    }
    expect(() => provider.capabilitiesFor?.('seedance2_6')).toThrow(/not supported/)
  })

  test('seedance 2.0 uses its own 480p ratios and rejects reference videos in I2V', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'task-4' }))
    const provider = createRunwayProvider({ apiKey: 'k', fetchFn })
    await provider.generate(baseRequest({ model: 'seedance2', resolution: '480p' }))
    expect(JSON.parse(String(calls[0]!.init.body)).ratio).toBe('864:496')
    await expect(provider.generate(baseRequest({
      model: 'seedance2',
      mode: 'image_to_video',
      firstFrame: frame('first'),
      referenceVideos: [{ url: 'https://cdn.example/v.mp4', role: 'feature' }],
    }))).rejects.toMatchObject({
      message: expect.stringContaining('does not accept reference videos in image-to-video'),
    })
  })

  test('happywan maps adaptive ratios, restricts 4K to Prime and blocks keyframe + reference audio', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'task-5' }))
    const provider = createRunwayProvider({ apiKey: 'k', fetchFn })
    expect(provider.capabilitiesFor?.('happywan')).toMatchObject({
      durationRange: [2, 45], resolutions: ['480p', '720p', '1080p'],
    })
    expect(provider.capabilitiesFor?.('happywan_prime')).toMatchObject({
      resolutions: ['480p', '720p', '1080p', '4k'],
    })
    await provider.generate(baseRequest({
      model: 'happywan',
      aspectRatio: 'adaptive',
      resolution: '720p',
      referenceImages: [frame('img')],
      referenceImageLabels: ['布景「码头」堪景图'],
    }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.ratio).toBe('auto_720p')
    expect(body.duration).toBe(5)
    expect(body.audio).toBe(true)
    expect(body.promptText).toContain('Image 1=布景「码头」堪景图')
    expect(body.seed).toBeUndefined()

    await provider.generate(baseRequest({ model: 'happywan_prime', aspectRatio: 'adaptive', resolution: '4k' }))
    expect(JSON.parse(String(calls[1]!.init.body)).ratio).toBe('auto_4k')

    await expect(provider.generate(baseRequest({
      model: 'happywan',
      mode: 'image_to_video',
      firstFrame: frame('first'),
      referenceAudios: [{ url: 'https://cdn.example/a.mp3' }],
    }))).rejects.toMatchObject({ message: expect.stringContaining('keyframe mode') })
  })

  test('kling 4.5 uses Runway tiers and sends only first/last frame images', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'task-6' }))
    const provider = createRunwayProvider({ apiKey: 'k', fetchFn })
    expect(provider.capabilitiesFor?.('kling_4_5')).toMatchObject({
      durationRange: [3, 45], resolutions: ['480p', '1080p'], maxReferenceImages: 0,
      supports: { audio: false, seed: false },
    })
    await provider.generate(baseRequest({ model: 'kling_4_5', resolution: '1080p', durationSec: 45 }))
    const t2v = JSON.parse(String(calls[0]!.init.body))
    expect(t2v).toMatchObject({ model: 'kling_4_5', ratio: '1920:1080', duration: 45 })
    expect(t2v.audio).toBeUndefined()

    await provider.generate(baseRequest({
      model: 'kling_4_5', mode: 'image_to_video', aspectRatio: '16:9', resolution: '480p',
      firstFrame: frame('f'), lastFrame: frame('l'),
    }))
    const i2v = JSON.parse(String(calls[1]!.init.body))
    expect(i2v.ratio).toBe('auto_480p')
    expect(i2v.promptImage.map((item: { position: string }) => item.position)).toEqual(['first', 'last'])
    await expect(provider.generate(baseRequest({
      model: 'kling_4_5', referenceImages: [frame('img')],
    }))).rejects.toMatchObject({ message: expect.stringContaining('does not accept reference images') })
  })

  test('pixverse v7 sends resolution, supports references only in T2V and uses @Image1 prompt tags', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'task-7' }))
    const provider = createRunwayProvider({ apiKey: 'k', fetchFn })
    await provider.generate(baseRequest({
      model: 'pixverse_v7', resolution: '1080p', aspectRatio: 'adaptive', durationSec: 60,
      referenceImages: [frame('img')],
      referenceImageLabels: ['角色「林萧」形象图'],
    }))
    const t2v = JSON.parse(String(calls[0]!.init.body))
    expect(t2v).toMatchObject({
      model: 'pixverse_v7', resolution: '1080p', ratio: 'auto', duration: 60,
    })
    expect(t2v.promptText).toContain('@Image1=角色「林萧」形象图')
    expect(t2v.references).toHaveLength(1)

    await provider.generate(baseRequest({
      model: 'pixverse_v7', mode: 'image_to_video', resolution: '720p', firstFrame: frame('f'),
    }))
    const i2v = JSON.parse(String(calls[1]!.init.body))
    expect(i2v.resolution).toBe('720p')
    expect(i2v.ratio).toBeUndefined()
    expect(i2v.references).toBeUndefined()
    expect(i2v.promptImage).toHaveLength(1)
  })

  test('checkTask polls, downloads SUCCEEDED output and throws on FAILED', async () => {
    const video = Buffer.from([1, 2, 3])
    const { fetchFn, calls } = fakeFetch((url) => {
      if (url.includes('/v1/tasks/task-1')) {
        return okJson({ id: 'task-1', status: 'SUCCEEDED', output: ['https://cdn.example/out.mp4'] })
      }
      return new Response(new Uint8Array(video), { status: 200, headers: { 'content-type': 'video/mp4' } })
    })
    const provider = createRunwayProvider({ apiKey: 'k', fetchFn })
    const result = await provider.checkTask('task-1')
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.videos[0]).toMatchObject({ data: video, mimeType: 'video/mp4' })
    }
    expect(calls[0]!.url).toBe('https://api.dev.runwayml.com/v1/tasks/task-1')

    const failed = createRunwayProvider({
      apiKey: 'k',
      fetchFn: fakeFetch(() => okJson({ id: 'task-2', status: 'FAILED', failure: 'moderation' })).fetchFn,
    })
    await expect(failed.checkTask('task-2')).rejects.toMatchObject({
      code: 'PROVIDER_ERROR', message: expect.stringContaining('moderation'),
    })
    const pending = createRunwayProvider({
      apiKey: 'k',
      fetchFn: fakeFetch(() => okJson({ id: 'task-3', status: 'RUNNING' })).fetchFn,
    })
    await expect(pending.checkTask('task-3')).resolves.toEqual({ kind: 'pending', providerTaskId: 'task-3' })
  })
})
