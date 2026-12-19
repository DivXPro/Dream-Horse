import { describe, expect, test } from 'vitest'
import { createSeedanceVideoProvider } from '../src/videogen/providers/seedance.js'
import { SEEDANCE_26_MODEL, SEEDANCE_BASE_MODEL, SEEDANCE_DRAFT_MODEL, SEEDANCE_VIDEO_MODELS } from '../src/videogen/models.js'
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

describe('seedance 2.5 video provider (ark tasks)', () => {
  test('text-to-video supports 30s and 4k', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'cgt-123' }))
    const p = createSeedanceVideoProvider({ apiKey: 'ark', fetchFn })
    const result = await p.generate(baseRequest({ durationSec: 30, resolution: '4k' }))
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'cgt-123' })
    expect(calls[0]!.url).toBe('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer ark')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body).toMatchObject({
      model: SEEDANCE_BASE_MODEL,
      ratio: '16:9',
      duration: 30,
      resolution: '4k',
      generate_audio: true,
      watermark: false,
      camera_fixed: false,
    })
    expect(body.omni_reference_task_type).toBeUndefined()
    expect(body.output_format).toBeUndefined()
    expect(body.content).toEqual([{ type: 'text', text: '海鸥掠过黄昏的海面' }])
  })

  test('draft uses the base model, draft:true and the 480p capability', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'cgt-draft' }))
    const p = createSeedanceVideoProvider({ apiKey: 'ark', fetchFn })
    expect(p.capabilitiesFor?.(SEEDANCE_DRAFT_MODEL)?.resolutions).toEqual(['480p'])
    await p.generate(baseRequest({ model: SEEDANCE_DRAFT_MODEL, resolution: '720p' }))
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      model: SEEDANCE_BASE_MODEL,
      resolution: '480p',
      draft: true,
    })
  })

  test('audio defaults on (sync audio is bill-neutral) and options.audio=false opts out', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'cgt-a' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ options: { audio: false } }))
    expect(JSON.parse(String(calls[0]!.init.body)).generate_audio).toBe(false)
  })

  test('first/last frames use adaptive ratio and avoid the reference task type', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'cgt-1' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        mode: 'image_to_video',
        aspectRatio: '9:16',
        firstFrame: { mimeType: 'image/png', data: Buffer.from('f') },
        lastFrame: { mimeType: 'image/png', data: Buffer.from('l') },
        frameUrls: { first: 'https://my.host/a1', last: 'https://my.host/a2' },
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.ratio).toBe('adaptive')
    expect(body.content).toHaveLength(3)
    expect(body.content[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'https://my.host/a1' },
      role: 'first_frame',
    })
    expect(body.content[2]).toEqual({
      type: 'image_url',
      image_url: { url: 'https://my.host/a2' },
      role: 'last_frame',
    })
    expect(body.omni_reference_task_type).toBeUndefined()
  })

  test('all-modal references map images/videos/audios and prompt legend', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'cgt-2' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        referenceImageUrls: ['https://my.host/i1', 'https://my.host/i2'],
        referenceImageLabels: ['角色「林萧」形象图', '布景「码头」堪景图'],
        referenceVideos: [{ url: 'https://my.host/v1', label: '角色「林萧」动作参考', role: 'feature' }],
        referenceAudios: [{ url: 'https://my.host/a1', label: '角色「林萧」音色参考' }],
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.omni_reference_task_type).toBe('reference')
    expect(body.ratio).toBe('16:9')
    expect(body.content.slice(1)).toEqual([
      { type: 'image_url', image_url: { url: 'https://my.host/i1' }, role: 'reference_image' },
      { type: 'image_url', image_url: { url: 'https://my.host/i2' }, role: 'reference_image' },
      { type: 'video_url', video_url: { url: 'https://my.host/v1' }, role: 'reference_video' },
      { type: 'audio_url', audio_url: { url: 'https://my.host/a1' }, role: 'reference_audio' },
    ])
    const prompt = body.content[0].text as string
    expect(prompt).toContain('【参考素材映射】')
    expect(prompt).toContain('角色「林萧」：@图片1 为外观；@视频1 为动作/运镜；@音频1 为音色。')
    expect(prompt).toContain('布景「码头」：@图片2 为布景空间。')
  })

  test('edit uses omni task type edit, adaptive ratio and duration -1', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'cgt-3' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        videoOperation: 'edit',
        durationSec: 10,
        referenceVideos: [{ url: 'https://my.host/base', label: '待编辑视频', role: 'edit' }],
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.omni_reference_task_type).toBe('edit')
    expect(body.ratio).toBe('adaptive')
    expect(body.duration).toBe(-1)
    expect(body.output_format).toBe('mov')
  })

  test('extend uses omni task type extend and keeps a real duration', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'cgt-4' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        videoOperation: 'extend',
        durationSec: 12,
        referenceVideos: [{ url: 'https://my.host/v', label: '参考视频 1', role: 'feature' }],
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.omni_reference_task_type).toBe('extend')
    expect(body.ratio).toBe('adaptive')
    expect(body.duration).toBe(12)
    expect(body.output_format).toBe('mov')
  })

  test('edit without a reference video is rejected', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ id: 'x' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await expect(p.generate(baseRequest({ videoOperation: 'edit' }))).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      message: expect.stringContaining('requires a reference video'),
    })
  })

  test('frames and all-modal references cannot be mixed', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ id: 'x' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await expect(
      p.generate(
        baseRequest({
          firstFrame: { mimeType: 'image/png', data: Buffer.from('f') },
          frameUrls: { first: 'https://my.host/f' },
          referenceImageUrls: ['https://my.host/r'],
        }),
      ),
    ).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      message: expect.stringContaining('does not allow first/last frames'),
    })
  })

  test('first/last frames fall back to data URIs when no URLs exist', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'x' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        mode: 'image_to_video',
        firstFrame: { mimeType: 'image/png', data: Buffer.from('f') },
        lastFrame: { mimeType: 'image/png', data: Buffer.from('l') },
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.content[1]).toEqual({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${Buffer.from('f').toString('base64')}` },
      role: 'first_frame',
    })
    expect(body.content[2]).toEqual({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${Buffer.from('l').toString('base64')}` },
      role: 'last_frame',
    })
  })

  test('reference images and audio fall back to data URIs', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'x' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        referenceImages: [{ mimeType: 'image/png', data: Buffer.from('img') }],
        referenceImageLabels: ['角色「林萧」形象图'],
        referenceAudios: [{ mimeType: 'audio/mpeg', data: Buffer.from('aud'), label: '角色「林萧」音色参考' }],
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.omni_reference_task_type).toBe('reference')
    expect(body.content[1]).toEqual({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${Buffer.from('img').toString('base64')}` },
      role: 'reference_image',
    })
    expect(body.content[2]).toEqual({
      type: 'audio_url',
      audio_url: { url: `data:audio/mpeg;base64,${Buffer.from('aud').toString('base64')}` },
      role: 'reference_audio',
    })
    expect(body.content[0].text).toContain('角色「林萧」：@图片1 为外观；@音频1 为音色。')
  })

  test('groups multiple characters and keeps a shared audio mapped to both', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ id: 'x' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    const compiled = p.compilePrompt?.({
      ...baseRequest({
        referenceImageUrls: ['https://my.host/a1', 'https://my.host/a2', 'https://my.host/b1'],
        referenceImageLabels: [
          '角色「林萧」形象图',
          '角色「林萧」定妆照',
          '角色「顾里」形象图',
        ],
        referenceAudios: [
          { url: 'https://my.host/voice', label: '角色「林萧」；角色「顾里」共用音色参考' },
        ],
      }),
    })
    expect(compiled?.prompt).toContain('角色「林萧」：@图片1-2 为外观；@音频1 为音色。')
    expect(compiled?.prompt).toContain('角色「顾里」：@图片3 为外观；@音频1 为音色。')
    expect(compiled?.prompt).toContain('共用素材：@音频1 同时用于角色「林萧」、角色「顾里」。')
  })

  test('flash model exposes the 10/5/5 material caps', () => {
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn: fakeFetch(() => okJson({ id: 'x' })).fetchFn })
    const caps = p.capabilitiesFor?.('doubao-seedance-2-5-flash-261115')
    expect(caps).toMatchObject({
      maxReferenceImages: 10,
      maxReferenceVideos: 5,
      maxReferenceAudios: 5,
      maxTotalImages: 10,
      maxTotalReferences: 20,
    })
  })

  test('advertises Seedance 2.5 media constraints', () => {
    const p = createSeedanceVideoProvider({ apiKey: 'k' })
    expect(p.capabilities.referenceImageConstraint).toMatchObject({
      maxBytes: 30 * 1024 * 1024,
      minWidth: 300,
      maxWidth: 6000,
      minAspectRatio: 0.4,
      maxAspectRatio: 2.5,
    })
    expect(p.capabilities.referenceAudioConstraint).toMatchObject({
      maxBytes: 15 * 1024 * 1024,
      minDurationSec: 2,
      maxDurationSec: 30,
      maxTotalDurationSec: 30,
    })
    expect(p.capabilities.referenceVideoConstraint).toMatchObject({
      minFrameRate: 24,
      maxFrameRate: 60,
      maxTotalDurationSec: 30,
    })
  })

  test('rejects prompt references that do not exist in the content array', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ id: 'x' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await expect(
      p.generate(
        baseRequest({
          prompt: '参考@图片2',
          referenceImageUrls: ['https://my.host/only-one'],
          referenceImageLabels: ['角色「林萧」形象图'],
        }),
      ),
    ).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      message: expect.stringContaining('@图片2'),
    })
  })

  test('duration clamps to 4..30', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'x' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ durationSec: 90 }))
    expect(JSON.parse(String(calls[0]!.init.body)).duration).toBe(30)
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
    await expect(p.checkTask('x')).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      message: expect.stringContaining('bad prompt'),
    })
  })

  test('submit failure includes provider error message', async () => {
    const { fetchFn } = fakeFetch(() =>
      new Response(JSON.stringify({ error: { code: 'AuthenticationError', message: 'bad key' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    await expect(p.generate(baseRequest())).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      message: expect.stringContaining('bad key'),
    })
  })

  test('Seedance 2.6 is selectable and uses its documented resolution set', async () => {
    const { fetchFn, calls } = fakeFetch(() => okJson({ id: 'cgt-26' }))
    const p = createSeedanceVideoProvider({ apiKey: 'k', fetchFn })
    expect(SEEDANCE_VIDEO_MODELS[0]!.id).toBe(SEEDANCE_BASE_MODEL)
    expect(SEEDANCE_VIDEO_MODELS).toContainEqual({ id: SEEDANCE_26_MODEL, label: 'Seedance 2.6' })
    expect(p.defaultModel).toBe(SEEDANCE_BASE_MODEL)
    expect(p.capabilitiesFor?.(SEEDANCE_26_MODEL)).toMatchObject({
      durationRange: [4, 30],
      resolutions: ['720p', '1080p', '4k'],
      aspectRatios: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'],
      maxReferenceImages: 30,
      maxReferenceVideos: 10,
      maxReferenceAudios: 10,
      maxTotalReferences: 50,
    })
    await p.generate(baseRequest({
      model: SEEDANCE_26_MODEL,
      resolution: '4k',
      durationSec: 30,
      aspectRatio: '21:9',
    }))
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      model: SEEDANCE_26_MODEL,
      resolution: '4k',
      duration: 30,
      ratio: '21:9',
    })
    await p.generate(baseRequest({ model: SEEDANCE_26_MODEL, resolution: '480p', durationSec: 4 }))
    expect(JSON.parse(String(calls[1]!.init.body))).toMatchObject({
      model: SEEDANCE_26_MODEL,
      resolution: '720p',
      duration: 4,
    })
  })
})
