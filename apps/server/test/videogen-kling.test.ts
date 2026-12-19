import { describe, expect, test } from 'vitest'
import { createKlingVideoProvider } from '../src/videogen/providers/kling.js'
import { proModelForProvider } from '../src/videogen/service.js'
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

const subOk = () =>
  okJson({ code: 0, message: 'ok', request_id: 'req_1', data: { id: 'task_1', status: 'submitted' } })

describe('kling video provider (4 Flash / 4.0)', () => {
  test('text-to-video posts the Flash endpoint with settings and auth', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    const result = await p.generate(baseRequest())
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'task_1' })
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/text-to-video/kling-4.0-flash')
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers['authorization']).toBe('Bearer k')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body).toEqual({
      prompt: '雨夜码头，镜头缓慢推近',
      settings: { resolution: '720p', aspect_ratio: '16:9', duration: 5 },
      options: { watermark_info: { enabled: false } },
    })
  })

  test('model tiers advertise Flash for Standard and 4.0 for Pro', () => {
    const envKey = 'VIDEO_GEN_ULTRA_MODEL_KLING_VIDEO'
    const previous = process.env[envKey]
    delete process.env[envKey]
    try {
      const p = createKlingVideoProvider({ apiKey: 'k', fetchFn: fakeFetch(subOk).fetchFn })
      expect(p.defaultModel).toBe('kling-4.0-flash')
      expect(proModelForProvider('kling-video')).toBe('kling-4.0')
      expect(p.capabilitiesFor?.(p.defaultModel)).toMatchObject({
        durationRange: [3, 20], resolutions: ['720p'], maxFrames: 1, maxReferenceImages: 10,
        supports: { keyframes: false, lastFrame: false },
      })
      expect(p.capabilitiesFor?.('kling-4.0')).toMatchObject({
        durationRange: [3, 30], resolutions: ['720p', '1080p'], maxKeyframes: 10,
        supports: { keyframes: true, lastFrame: true },
      })
    } finally {
      if (previous === undefined) delete process.env[envKey]
      else process.env[envKey] = previous
    }
  })

  test('request.model selects the endpoint model instead of the Flash default', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ model: 'kling-custom-test' }))
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/text-to-video/kling-custom-test')
  })

  test('base url override is honoured', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', baseUrl: 'https://api-singapore.klingai.com/', fetchFn })
    await p.generate(baseRequest())
    expect(calls[0]!.url).toBe('https://api-singapore.klingai.com/text-to-video/kling-4.0-flash')
  })

  test('image-to-video sends first/last frames as inline base64 without aspect_ratio', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        model: 'kling-4.0',
        mode: 'image_to_video',
        firstFrame: { mimeType: 'image/png', data: Buffer.from('f') },
        lastFrame: { mimeType: 'image/png', data: Buffer.from('l') },
        frameUrls: { first: 'https://my.host/a1', last: 'https://my.host/a2' },
      }),
    )
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/image-to-video/kling-4.0')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.settings).toEqual({ resolution: '1080p', duration: 5 })
    expect(body.contents).toEqual([
      { type: 'prompt', text: '雨夜码头，镜头缓慢推近' },
      { type: 'first_frame', url: Buffer.from('f').toString('base64'), id: 'kf_1' },
      { type: 'last_frame', url: Buffer.from('l').toString('base64'), id: 'kf_2' },
    ])
  })

  test('multi-keyframes map to first/middle/last in order', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        model: 'kling-4.0',
        mode: 'image_to_video',
        keyframes: [
          { mimeType: 'image/png', data: Buffer.from('1') },
          { mimeType: 'image/png', data: Buffer.from('2') },
          { mimeType: 'image/png', data: Buffer.from('3') },
        ],
        keyframeUrls: ['https://my.host/k1', 'https://my.host/k2', 'https://my.host/k3'],
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.contents.slice(1)).toEqual([
      { type: 'first_frame', url: Buffer.from('1').toString('base64'), id: 'kf_1' },
      { type: 'middle_frame', url: Buffer.from('2').toString('base64'), id: 'kf_2' },
      { type: 'last_frame', url: Buffer.from('3').toString('base64'), id: 'kf_3' },
    ])
  })

  test('Flash rejects multiple frames before sending a request', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const provider = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await expect(provider.generate(baseRequest({
      mode: 'image_to_video',
      keyframeUrls: ['https://my.host/k1', 'https://my.host/k2'],
      referenceImageUrls: ['https://my.host/storyboard'],
    }))).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    expect(calls).toEqual([])
  })

  test('omni references use omni-video and keep a stable contents order', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        model: 'kling-4.0',
        mode: 'image_to_video',
        keyframes: [{ mimeType: 'image/png', data: Buffer.from('1') }],
        keyframeUrls: ['https://my.host/k1'],
        referenceImages: [{ mimeType: 'image/png', data: Buffer.from('r') }],
        referenceImageUrls: ['https://my.host/ref1'],
        referenceImageLabels: ['角色「林萧」形象图'],
        referenceVideos: [
          { url: 'https://my.host/feat', label: '参考视频 1', role: 'feature' },
          { url: 'https://my.host/base', label: '待编辑视频', role: 'edit' },
        ],
        subjects: [{ id: 'el_1', label: '主体 1' }],
        voices: [{ id: 'vc_1', label: '音色 1' }],
        options: { negativePrompt: '模糊' },
      }),
    )
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/omni-video/kling-4.0')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.contents.map((item: { type: string }) => item.type)).toEqual([
      'prompt',
      'first_frame',
      'refer_image',
      'feature_video',
      'base_video',
      'element',
      'voice',
    ])
    expect(body.contents[2]).toEqual({
      type: 'refer_image',
      url: Buffer.from('r').toString('base64'),
      id: 'image_1',
    })
    expect(body.contents[3]).toEqual({ type: 'feature_video', url: 'https://my.host/feat', id: 'video_1' })
    expect(body.contents[4]).toEqual({ type: 'base_video', url: 'https://my.host/base', id: 'base_1' })
    expect(body.contents[5]).toEqual({ type: 'element', element_id: 'el_1', id: 'element_1' })
    expect(body.contents[6]).toEqual({ type: 'voice', voice_id: 'vc_1', id: '1' })
    expect(body.settings.aspect_ratio).toBe('adaptive')
    const prompt = body.contents[0].text as string
    expect(prompt).toContain('Avoid: 模糊')
    expect(prompt).toContain('参考素材：')
    expect(prompt).toContain('@image_1=角色「林萧」形象图')
    expect(prompt).toContain('@video_1=参考视频 1')
    expect(prompt).toContain('@base_1=待编辑视频')
    expect(prompt).toContain('@element_1=主体 1')
    expect(prompt).toContain('@1=音色 1')
  })

  test('omni honours an explicit aspect ratio', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        aspectRatio: '9:16',
        aspectRatioExplicit: true,
        referenceImageUrls: ['https://my.host/ref1'],
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.settings.aspect_ratio).toBe('9:16')
  })

  test('compiled prompt includes the negative instruction exactly once', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    const request = baseRequest({
      options: { negativePrompt: '模糊' },
      subjects: [{ id: 'el_1', label: '主体「林萧」' }],
    })
    const compiled = p.compilePrompt!(request)
    expect(compiled.prompt).toContain('Avoid: 模糊')

    await p.generate({ ...request, compiled, prompt: compiled.prompt })
    const body = JSON.parse(String(calls[0]!.init.body))
    const prompt = body.contents[0].text as string
    expect(prompt.match(/Avoid: 模糊/g)).toHaveLength(1)
  })

  test('resolution snaps 480p→720p / 4k→1080p, ratio 21:9 is kept', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ model: 'kling-4.0', resolution: '4k', aspectRatio: '21:9' }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.settings.resolution).toBe('1080p')
    expect(body.settings.aspect_ratio).toBe('21:9')
  })

  test('watermark flag is forwarded', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({ options: { watermark: true } }))
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.options.watermark_info.enabled).toBe(true)
  })

  test('keeps a separate prop photo bound to the one phone already in the first frame', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const provider = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    const purpose = '只补首帧妆台右侧那部手机的裂纹'
    const scope = '她拿起同一部手机的镜头'
    const request = baseRequest({
      model: 'kling-4.0', mode: 'image_to_video',
      prompt: '首帧妆台右侧只有一部碎屏手机。她右手拿起那部手机，原处留空。',
      firstFrame: { mimeType: 'image/png', data: Buffer.from('first') },
      referenceImages: [{ mimeType: 'image/png', data: Buffer.from('prop') }],
      referenceImageLabels: ['道具「碎屏手机」设定图'],
      referenceImageUsages: [{ purpose, scope }],
    })
    const compiled = provider.compilePrompt!(request)
    await provider.generate({ ...request, prompt: compiled.prompt, compiled })

    const { contents } = JSON.parse(String(calls[0]!.init.body))
    expect(contents.slice(1)).toMatchObject([
      { type: 'first_frame', id: 'kf_1' },
      { type: 'refer_image', id: 'image_1' },
    ])
    expect(contents[0].text).toContain(request.prompt)
    expect(contents[0].text).toContain(`@image_1=道具「碎屏手机」设定图(用途:${purpose};作用范围:${scope})`)
  })

  test('image inputs fall back to raw base64 when no public URLs exist', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        model: 'kling-4.0',
        mode: 'image_to_video',
        firstFrame: { mimeType: 'image/png', data: Buffer.from('first') },
        lastFrame: { mimeType: 'image/png', data: Buffer.from('last') },
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.contents[1]).toEqual({
      type: 'first_frame',
      url: Buffer.from('first').toString('base64'),
      id: 'kf_1',
    })
    expect(body.contents[2]).toEqual({
      type: 'last_frame',
      url: Buffer.from('last').toString('base64'),
      id: 'kf_2',
    })
  })

  test('reference images fall back to base64 and still select the omni endpoint', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        referenceImages: [{ mimeType: 'image/png', data: Buffer.from('ref') }],
        referenceImageLabels: ['角色「林萧」形象图'],
      }),
    )
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/omni-video/kling-4.0-flash')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.contents[1]).toEqual({
      type: 'refer_image',
      url: Buffer.from('ref').toString('base64'),
      id: 'image_1',
    })
    expect(body.contents[0].text).toContain('@image_1=角色「林萧」形象图')
  })

  test('omni reference videos fall back to raw base64 when no URLs exist', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        model: 'kling-4.0',
        referenceVideos: [
          {
            mimeType: 'video/mp4',
            data: Buffer.from('feature-video'),
            label: '参考视频 1',
            role: 'feature',
          },
          {
            mimeType: 'video/mp4',
            data: Buffer.from('base-video'),
            label: '待编辑视频',
            role: 'edit',
          },
        ],
      }),
    )
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/omni-video/kling-4.0')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.contents[1]).toEqual({
      type: 'feature_video',
      url: Buffer.from('feature-video').toString('base64'),
      id: 'video_1',
    })
    expect(body.contents[2]).toEqual({
      type: 'base_video',
      url: Buffer.from('base-video').toString('base64'),
      id: 'base_1',
    })
  })

  test('omni reference videos prefer inline base64 over available URLs', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(
      baseRequest({
        model: 'kling-4.0',
        referenceVideos: [
          {
            url: 'https://my.host/feature.mp4',
            mimeType: 'video/mp4',
            data: Buffer.from('inline-feature'),
            label: '参考视频 1',
            role: 'feature',
          },
          {
            url: 'https://my.host/base.mp4',
            mimeType: 'video/mp4',
            data: Buffer.from('inline-base'),
            label: '待编辑视频',
            role: 'edit',
          },
        ],
      }),
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.contents[1].url).toBe(Buffer.from('inline-feature').toString('base64'))
    expect(body.contents[2].url).toBe(Buffer.from('inline-base').toString('base64'))
  })

  test('submit code != 0 throws PROVIDER_ERROR with the provider message', async () => {
    const { fetchFn } = fakeFetch(() =>
      okJson({ code: 1101, message: 'account in arrears', request_id: 'req_2' }),
    )
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await expect(p.generate(baseRequest())).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      message: expect.stringContaining('account in arrears'),
    })
  })

  test('checkTask: processing stays pending and queries /tasks', async () => {
    const { fetchFn, calls } = fakeFetch(() =>
      okJson({ code: 0, data: [{ id: 'task_1', status: 'processing' }] }),
    )
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask('task_1')
    expect(result).toEqual({ kind: 'pending', providerTaskId: 'task_1' })
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/tasks?task_ids=task_1')
  })

  test('checkTask: succeeded downloads the video and parses duration', async () => {
    const video = Buffer.from([1, 2, 3, 4])
    const { fetchFn } = fakeFetch((url) => {
      if (url.includes('/tasks?')) {
        return okJson({
          code: 0,
          data: [
            {
              id: 'task_1',
              status: 'succeeded',
              outputs: [{ type: 'video', id: 'v1', url: 'https://results.example/v.mp4', duration: '5' }],
            },
          ],
        })
      }
      return new Response(new Uint8Array(video), { status: 200, headers: { 'content-type': 'video/mp4' } })
    })
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    const result = await p.checkTask('task_1')
    expect(result.kind).toBe('completed')
    if (result.kind === 'completed') {
      expect(result.videos[0]!.data).toEqual(video)
      expect(result.videos[0]!.mimeType).toBe('video/mp4')
      expect(result.videos[0]!.durationMs).toBe(5000)
    }
  })

  test('checkTask: failed throws with the task message', async () => {
    const { fetchFn } = fakeFetch(() =>
      okJson({ code: 0, data: [{ id: 'task_1', status: 'failed', message: 'content risk control' }] }),
    )
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await expect(p.checkTask('task_1')).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      message: expect.stringContaining('content risk control'),
    })
  })

  test('checkTask: code != 0 throws PROVIDER_ERROR', async () => {
    const { fetchFn } = fakeFetch(() => okJson({ code: 1000, message: 'auth failed', request_id: 'r' }))
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await expect(p.checkTask('task_1')).rejects.toMatchObject({
      code: 'PROVIDER_ERROR',
      message: expect.stringContaining('auth failed'),
    })
  })
})

describe('kling 4.5 preview', () => {
  const MODEL = 'kling-4.5-preview'
  const firstFrame = { mimeType: 'image/png', data: Buffer.from('first') }
  const lastFrame = { mimeType: 'image/png', data: Buffer.from('last') }

  test('advertises 480p/1080p, 3–45s and no reference materials', () => {
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn: fakeFetch(subOk).fetchFn })
    expect(p.capabilitiesFor?.(MODEL)).toMatchObject({
      aspectRatios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'],
      durationRange: [3, 45],
      resolutions: ['480p', '1080p'],
      maxFrames: 2,
      maxKeyframes: 2,
      maxReferenceImages: 0,
      maxReferenceVideos: 0,
      maxReferenceAudios: 0,
      supports: {
        seed: false,
        audio: false,
        lastFrame: true,
        keyframes: true,
        videoEdit: false,
        videoExtend: false,
        mixedReferences: false,
      },
    })
  })

  test('text-to-video posts the 4.5 endpoint with mapped resolution and adaptive ratio', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({
      model: MODEL,
      resolution: '720p',
      durationSec: 45,
      aspectRatio: 'adaptive',
      aspectRatioExplicit: true,
    }))
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/text-to-video/kling-4.5-preview')
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      prompt: '雨夜码头，镜头缓慢推近',
      settings: { resolution: '1080p', aspect_ratio: 'adaptive', duration: 45 },
      options: { watermark_info: { enabled: false } },
    })
  })

  test('image-to-video sends first/last frames without aspect_ratio', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await p.generate(baseRequest({
      model: MODEL,
      mode: 'image_to_video',
      resolution: '480p',
      firstFrame,
      lastFrame,
    }))
    expect(calls[0]!.url).toBe('https://api-beijing.klingai.com/image-to-video/kling-4.5-preview')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.settings).toEqual({ resolution: '480p', duration: 5 })
    expect(body.contents.map(({ type, id }: { type: string; id: string }) => [type, id])).toEqual([
      ['prompt', undefined],
      ['first_frame', 'kf_1'],
      ['last_frame', 'kf_2'],
    ])
  })

  test('rejects reference materials and last-frame-only requests', async () => {
    const { fetchFn, calls } = fakeFetch(subOk)
    const p = createKlingVideoProvider({ apiKey: 'k', fetchFn })
    await expect(p.generate(baseRequest({
      model: MODEL,
      referenceImages: [{ mimeType: 'image/png', data: Buffer.from('r') }],
    }))).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('does not support reference') })
    await expect(p.generate(baseRequest({
      model: MODEL,
      referenceAudios: [{ mimeType: 'audio/mpeg', data: Buffer.from('a') }],
    }))).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    await expect(p.generate(baseRequest({
      model: MODEL,
      mode: 'image_to_video',
      lastFrame,
    }))).rejects.toMatchObject({ code: 'INVALID_REQUEST', message: expect.stringContaining('requires a first frame') })
    expect(calls).toHaveLength(0)
  })
})
